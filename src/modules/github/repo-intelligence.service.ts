import {
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmbeddingChunkType, RepoFileType } from '@prisma/client';
import { githubEndpoints } from '../../common/github/github-client.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GithubService } from './github.service.js';
import {
  buildEmbeddingChunksForFile,
  classifyRepoFile,
  getFileExtension,
  isResolvableRepoLink,
  parseCodeFile,
  parseMarkdownSections,
  resolveImportTarget,
  shouldIgnoreRepoPath,
  type PreparedEmbeddingChunk,
} from './repo-intelligence.parser.js';
import {
  extractDiscoveredTestsFromFile,
  isTestRepoPath,
  type RepoTestFrameworkContext,
} from './repo-test-discovery.parser.js';

interface TreeBlobEntry {
  path: string;
  sha: string;
  size: number;
  fileType: RepoFileType;
  extension: string;
}

export interface SemanticSearchHit {
  id: string;
  repositoryId: string;
  repositoryName: string;
  chunkType: EmbeddingChunkType;
  filePath: string;
  symbolName: string | null;
  startLine: number;
  endLine: number;
  commitSha: string | null;
  content: string;
  score: number;
  relatedTests: string[];
  relatedDocs: string[];
}

const FILE_TYPE_PRIORITY: Record<RepoFileType, number> = {
  DOC: 0,
  SCHEMA: 1,
  WORKFLOW: 2,
  CONFIG: 3,
  TEST: 4,
  SOURCE: 5,
  OTHER: 6,
};

export interface RepoSyncStageStatus {
  status: 'idle' | 'syncing' | 'completed' | 'failed';
  stage: number;
  totalStages: number;
  stageLabel: string;
  detail: string | null;
  processedFiles: number;
  totalFiles: number;
  discoveredTests: number;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

@Injectable()
export class RepoIntelligenceService {
  private readonly logger = new Logger(RepoIntelligenceService.name);
  private readonly syncJobs = new Map<string, RepoSyncStageStatus>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly githubService: GithubService,
  ) {}

  updateSyncProgress(
    repositoryId: string,
    patch: Partial<RepoSyncStageStatus>,
  ): RepoSyncStageStatus {
    const prev = this.syncJobs.get(repositoryId) ?? {
      status: 'syncing' as const,
      stage: 1,
      totalStages: 4,
      stageLabel: 'Syncing repository...',
      detail: null,
      processedFiles: 0,
      totalFiles: 0,
      discoveredTests: 0,
      error: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
    };
    const next: RepoSyncStageStatus = { ...prev, ...patch };
    this.syncJobs.set(repositoryId, next);
    return next;
  }

  async getSyncStatus(repositoryId: string): Promise<RepoSyncStageStatus> {
    const active = this.syncJobs.get(repositoryId);
    if (active) {
      return active;
    }
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: {
        indexingStatus: true,
        indexingError: true,
        lastIndexedAt: true,
        lastSyncedAt: true,
        _count: {
          select: {
            indexedFiles: true,
            discoveredTests: true,
          },
        },
      },
    });
    if (!repo) {
      return {
        status: 'idle',
        stage: 0,
        totalStages: 4,
        stageLabel: 'Idle',
        detail: null,
        processedFiles: 0,
        totalFiles: 0,
        discoveredTests: 0,
        error: null,
        startedAt: null,
        completedAt: null,
      };
    }

    const mappedStatus: RepoSyncStageStatus['status'] =
      repo.indexingStatus === 'INDEXING'
        ? 'syncing'
        : repo.indexingStatus === 'FAILED'
          ? 'failed'
          : repo.indexingStatus === 'INDEXED'
            ? 'completed'
            : 'idle';

    return {
      status: mappedStatus,
      stage: mappedStatus === 'completed' ? 4 : mappedStatus === 'syncing' ? 3 : 0,
      totalStages: 4,
      stageLabel:
        mappedStatus === 'syncing'
          ? 'Indexing repository...'
          : mappedStatus === 'failed'
            ? 'Sync failed'
            : mappedStatus === 'completed'
              ? 'Synced'
              : 'Idle',
      detail: null,
      processedFiles: repo._count.indexedFiles,
      totalFiles: repo._count.indexedFiles,
      discoveredTests: repo._count.discoveredTests,
      error: repo.indexingError ?? null,
      startedAt: null,
      completedAt:
        repo.lastIndexedAt?.toISOString() ??
        repo.lastSyncedAt?.toISOString() ??
        null,
    };
  }

  private getGeminiConfig() {
    const apiKey =
      this.configService.get<string>('integrations.geminiApiKey')?.trim() || '';
    const model =
      this.configService.get<string>('integrations.geminiEmbeddingModel')?.trim() ||
      'gemini-embedding-001';
    return { apiKey, model };
  }

  async embedTexts(
    texts: string[],
    taskType: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY',
  ): Promise<(number[] | null)[]> {
    if (texts.length === 0) return [];
    const { apiKey, model } = this.getGeminiConfig();
    if (!apiKey) {
      return texts.map(() => null);
    }

    const results: (number[] | null)[] = [];
    const batchSize = 50;
    let rateLimited = false;

    const callBatch = (slice: string[]) =>
      fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requests: slice.map((text) => ({
              model: `models/${model}`,
              content: { parts: [{ text: text.slice(0, 6000) }] },
              taskType,
              outputDimensionality: 768,
            })),
          }),
          signal: AbortSignal.timeout(20_000),
        },
      );

    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts.slice(i, i + batchSize);
      if (rateLimited) {
        for (let j = 0; j < slice.length; j += 1) results.push(null);
        continue;
      }
      if (i > 0) {
        await new Promise((r) => setTimeout(r, 350));
      }
      try {
        let res = await callBatch(slice);

        if (res.status === 429) {
          await new Promise((r) => setTimeout(r, 1500));
          res = await callBatch(slice);
        }

        if (!res.ok) {
          if (res.status === 429) {
            rateLimited = true;
            this.logger.warn(
              'Gemini batchEmbedContents HTTP 429 — pausing remaining embeddings for this pass',
            );
          } else {
            this.logger.warn(`Gemini batchEmbedContents HTTP ${res.status}`);
          }
          for (let j = 0; j < slice.length; j += 1) results.push(null);
          continue;
        }

        const json = (await res.json()) as {
          embeddings?: { values?: number[] }[];
        };
        const embs = json.embeddings ?? [];
        for (let j = 0; j < slice.length; j += 1) {
          const vals = embs[j]?.values;
          results.push(Array.isArray(vals) && vals.length === 768 ? vals : null);
        }
      } catch (err) {
        this.logger.warn(
          `Gemini embedding error: ${err instanceof Error ? err.message : 'unknown'}`,
        );
        for (let j = 0; j < slice.length; j += 1) results.push(null);
      }
    }

    return results;
  }

  async queueIndexRepository(params: {
    repositoryId: string;
    userId?: string | null;
    mode?: 'full' | 'incremental';
    deep?: boolean;
  }) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: params.repositoryId },
      select: { id: true, fullName: true, indexedCommitSha: true },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const mode = params.mode ?? (repo.indexedCommitSha ? 'incremental' : 'full');
    await this.prisma.repositoryConnection.update({
      where: { id: repo.id },
      data: { indexingStatus: 'INDEXING', indexingError: null },
    });

    this.updateSyncProgress(repo.id, {
      status: 'syncing',
      stage: 3,
      totalStages: 4,
      stageLabel: 'Scanning repository file tree & git history...',
      detail: null,
      processedFiles: 0,
      error: null,
      completedAt: null,
    });

    void this.indexRepository({
      repositoryId: repo.id,
      userId: params.userId,
      mode,
      ...(params.deep !== undefined ? { deep: params.deep } : {}),
    }).catch((err) => {
      this.logger.warn(
        `Background index failed for ${repo.fullName}: ${err instanceof Error ? err.message : 'unknown'}`,
      );
    });

    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      mode,
      deep: params.deep ?? true,
      indexingStatus: 'INDEXING' as const,
      queued: true,
      indexedCommitSha: repo.indexedCommitSha,
      filesProcessed: 0,
      removedFiles: 0,
      embeddedChunks: 0,
    };
  }

  async indexRepository(params: {
    repositoryId: string;
    userId?: string | null;
    mode?: 'full' | 'incremental';
    deep?: boolean;
    branch?: string | null;
    beforeSha?: string | null;
    afterSha?: string | null;
    explicitToken?: string | null;
  }) {
    const isDeep = params.deep ?? true;
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: params.repositoryId },
      include: { project: { select: { id: true, code: true, name: true, ownerId: true } } },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const effectiveUserId = params.userId || repo.project.ownerId || '';
    const base = githubEndpoints.repo(repo.owner, repo.repo);

    await this.prisma.repositoryConnection.update({
      where: { id: repo.id },
      data: { indexingStatus: 'INDEXING', indexingError: null },
    });

    this.updateSyncProgress(repo.id, {
      status: 'syncing',
      stage: 3,
      totalStages: 4,
      stageLabel: 'Scanning repository file tree & git history...',
      detail: null,
      processedFiles: 0,
      error: null,
      completedAt: null,
    });

    try {
      // 1. Sync repository metadata, branches, tags, issues, and head commit
      const [repoMetaRes, branchHeadRes] = await Promise.all([
        this.githubService.fetchGitHubApi(effectiveUserId, base, {
          explicitToken: params.explicitToken,
        }),
        this.githubService.fetchGitHubApi(
          effectiveUserId,
          `${base}/branches/${encodeURIComponent(repo.defaultBranch)}`,
          { explicitToken: params.explicitToken },
        ),
      ]);

      let defaultBranch = repo.defaultBranch;
      if (repoMetaRes.response.ok) {
        const metaJson = (await repoMetaRes.response.json()) as {
          default_branch?: string;
          language?: string | null;
          visibility?: string | null;
          private?: boolean;
          description?: string | null;
          stargazers_count?: number;
        };
        defaultBranch = metaJson.default_branch || defaultBranch;
        await this.prisma.repositoryConnection.update({
          where: { id: repo.id },
          data: {
            defaultBranch,
            language: metaJson.language ?? repo.language,
            visibility:
              metaJson.visibility ?? (metaJson.private ? 'private' : 'public'),
            description: metaJson.description ?? repo.description,
            starsCount: metaJson.stargazers_count ?? repo.starsCount,
          },
        });
      }

      const targetBranch = params.branch?.trim() || defaultBranch;

      let headSha = params.afterSha?.trim() || '';
      if (!headSha && branchHeadRes.response.ok) {
        const brJson = (await branchHeadRes.response.json()) as {
          commit?: { sha?: string };
        };
        headSha = brJson.commit?.sha ?? '';
      }

      // Sync branches, tags, issues, commits, and PR details in parallel (best-effort)
      await Promise.all([
        this.syncBranchesAndTags(
          repo.id,
          repo.projectId,
          effectiveUserId,
          base,
          defaultBranch,
          params.explicitToken,
        ),
        this.syncIssues(
          repo.id,
          repo.projectId,
          effectiveUserId,
          base,
          params.explicitToken,
        ),
        this.syncCommits(
          repo.id,
          repo.projectId,
          effectiveUserId,
          base,
          defaultBranch,
          params.explicitToken,
        ),
        this.syncPullRequestDetails(
          repo.id,
          effectiveUserId,
          base,
          params.explicitToken,
        ),
      ]);

      // 2. Determine files to index (Incremental Compare vs Full Tree)
      const previousSha = params.beforeSha || repo.indexedCommitSha;
      let usedIncremental = false;
      let treeScanOk = false;
      const changedBlobs: TreeBlobEntry[] = [];
      const removedPaths: string[] = [];
      let allKnownPaths = new Set<string>();
      const deepPendingBlobs: TreeBlobEntry[] = [];

      if (
        params.mode === 'incremental' &&
        previousSha &&
        headSha &&
        previousSha !== headSha
      ) {
        const compareAttempt = await this.githubService.fetchGitHubApi(
          effectiveUserId,
          `${base}/compare/${encodeURIComponent(previousSha)}...${encodeURIComponent(headSha)}`,
          { explicitToken: params.explicitToken },
        );
        if (compareAttempt.response.ok) {
          const cmpJson = (await compareAttempt.response.json()) as {
            files?: {
              filename: string;
              status: string;
              sha?: string;
            }[];
          };
          usedIncremental = true;
          for (const f of cmpJson.files ?? []) {
            if (f.status === 'removed') {
              removedPaths.push(f.filename);
              continue;
            }
            if (shouldIgnoreRepoPath(f.filename, 0)) continue;
            changedBlobs.push({
              path: f.filename,
              sha: f.sha || headSha,
              size: 0,
              fileType: classifyRepoFile(f.filename),
              extension: getFileExtension(f.filename),
            });
          }
        }
      }

      if (!usedIncremental) {
        const treeRef = headSha || defaultBranch;
        const treeAttempt = await this.githubService.fetchGitHubApi(
          effectiveUserId,
          `${base}/git/trees/${encodeURIComponent(treeRef)}?recursive=1`,
          { explicitToken: params.explicitToken },
        );
        if (treeAttempt.response.ok) {
          treeScanOk = true;
          const treeJson = (await treeAttempt.response.json()) as {
            sha?: string;
            tree?: { path: string; type: string; sha: string; size?: number }[];
          };
          if (!headSha && treeJson.sha) {
            headSha = treeJson.sha;
          }
          const existingFiles = await this.prisma.repoIndexedFile.findMany({
            where: { repositoryId: repo.id, isDeleted: false },
            select: { path: true, sha: true },
          });
          const existingShaMap = new Map(existingFiles.map((e) => [e.path, e.sha]));

          const treeBlobs = (treeJson.tree ?? [])
            .filter(
              (n) =>
                n.type === 'blob' && !shouldIgnoreRepoPath(n.path, n.size ?? 0),
            )
            .map((n) => ({
              path: n.path,
              sha: n.sha,
              size: n.size ?? 0,
              fileType: classifyRepoFile(n.path),
              extension: getFileExtension(n.path),
            }));

          const treePathSet = new Set(treeBlobs.map((b) => b.path));
          allKnownPaths = treePathSet;

          for (const existing of existingFiles) {
            if (!treePathSet.has(existing.path)) {
              removedPaths.push(existing.path);
            }
          }

          for (const blob of treeBlobs) {
            if (existingShaMap.get(blob.path) !== blob.sha) {
              changedBlobs.push(blob);
            }
          }

          if (isDeep) {
            const [symPaths, docPaths, chunkPaths] = await Promise.all([
              this.prisma.repoCodeSymbol.findMany({
                where: { repositoryId: repo.id },
                select: { filePath: true },
                distinct: ['filePath'],
              }),
              this.prisma.repoDocSection.findMany({
                where: { repositoryId: repo.id },
                select: { filePath: true },
                distinct: ['filePath'],
              }),
              this.prisma.repoEmbeddingChunk.findMany({
                where: { repositoryId: repo.id },
                select: { filePath: true },
                distinct: ['filePath'],
              }),
            ]);
            const parsedDeepSet = new Set([
              ...symPaths.map((r) => r.filePath),
              ...docPaths.map((r) => r.filePath),
              ...chunkPaths.map((r) => r.filePath),
            ]);
            const changedSet = new Set(changedBlobs.map((b) => b.path));
            for (const blob of treeBlobs) {
              if (
                blob.fileType !== 'OTHER' &&
                !changedSet.has(blob.path) &&
                !parsedDeepSet.has(blob.path)
              ) {
                deepPendingBlobs.push(blob);
              }
            }
          }
        }
      }

      // Remove deleted files and their downstream records
      if (removedPaths.length > 0) {
        await this.prisma.repoIndexedFile.updateMany({
          where: { repositoryId: repo.id, path: { in: removedPaths } },
          data: { isDeleted: true },
        });
        await this.prisma.repoEmbeddingChunk.deleteMany({
          where: { repositoryId: repo.id, filePath: { in: removedPaths } },
        });
      }

      // Sort changed files by priority without dropping files in larger repos
      changedBlobs.sort(
        (a, b) => FILE_TYPE_PRIORITY[a.fileType] - FILE_TYPE_PRIORITY[b.fileType],
      );
      const deepCandidateMap = new Map<string, TreeBlobEntry>();
      for (const b of changedBlobs) deepCandidateMap.set(b.path, b);
      if (isDeep) {
        for (const b of deepPendingBlobs) deepCandidateMap.set(b.path, b);
      }
      const parseSourceList = Array.from(deepCandidateMap.values()).sort(
        (a, b) => FILE_TYPE_PRIORITY[a.fileType] - FILE_TYPE_PRIORITY[b.fileType],
      );
      const filesToParse = isDeep
        ? parseSourceList.filter((b) => b.fileType !== 'OTHER')
        : parseSourceList.filter((b) => b.fileType === 'TEST');

      this.updateSyncProgress(repo.id, {
        stage: 3,
        totalStages: 4,
        stageLabel: 'Updating file tree...',
        detail: `${changedBlobs.length} changed file(s) · ${filesToParse.length} file(s) queued to parse`,
        totalFiles: filesToParse.length,
        processedFiles: 0,
      });

      // Upsert Layer 1 metadata for all changed blobs in batches
      const blobsToUpsert = changedBlobs;
      for (let i = 0; i < blobsToUpsert.length; i += 15) {
        const batch = blobsToUpsert.slice(i, i + 15);
        await Promise.all(
          batch.map((blob) =>
            this.prisma.repoIndexedFile.upsert({
              where: {
                repositoryId_path: { repositoryId: repo.id, path: blob.path },
              },
              update: {
                extension: blob.extension,
                fileType: blob.fileType,
                sha: blob.sha,
                sizeBytes: blob.size,
                lastCommitSha: headSha || null,
                isDeleted: false,
              },
              create: {
                repositoryId: repo.id,
                projectId: repo.projectId,
                path: blob.path,
                extension: blob.extension,
                fileType: blob.fileType,
                sha: blob.sha,
                sizeBytes: blob.size,
                lastCommitSha: headSha || null,
                isDeleted: false,
              },
            }),
          ),
        );
      }

      const activeFiles = await this.prisma.repoIndexedFile.findMany({
        where: { repositoryId: repo.id, isDeleted: false },
        select: { id: true, path: true, fileType: true },
      });
      const pathToFile = new Map(activeFiles.map((f) => [f.path, f]));
      if (allKnownPaths.size === 0) {
        allKnownPaths = new Set(activeFiles.map((f) => f.path));
      }

      const pendingChunks: PreparedEmbeddingChunk[] = [];
      const parsedTestContents = new Map<string, string>();

      // Process Layer 2 (AST) + Layer 3 (Markdown) for modified/added files
      for (let i = 0; i < filesToParse.length; i += 8) {
        const batch = filesToParse.slice(i, i + 8);
        this.updateSyncProgress(repo.id, {
          stage: 4,
          totalStages: 4,
          stageLabel: 'Extracting code items, docs & test files...',
          detail: `${Math.min(i + batch.length, filesToParse.length)} / ${filesToParse.length} files`,
          processedFiles: Math.min(i + batch.length, filesToParse.length),
          totalFiles: filesToParse.length,
        });
        const contents = await Promise.all(
          batch.map((b) =>
            this.githubService.fetchRawRepoFile(
              effectiveUserId,
              repo.owner,
              repo.repo,
              b.path,
              params.explicitToken,
            ),
          ),
        );

        for (let idx = 0; idx < batch.length; idx += 1) {
          const blob = batch[idx];
          const content = contents[idx];
          const fileRecord = pathToFile.get(blob.path);
          if (!content || !fileRecord) continue;

          if (
            blob.fileType === 'SOURCE' ||
            blob.fileType === 'TEST' ||
            blob.fileType === 'SCHEMA'
          ) {
            if (blob.fileType === 'TEST') {
              parsedTestContents.set(blob.path, content);
            }
            if (!isDeep) {
              continue;
            }
            const parsed = parseCodeFile(blob.path, content);

            await this.prisma.repoCodeSymbol.deleteMany({
              where: { fileId: fileRecord.id },
            });
            if (parsed.symbols.length > 0) {
              await this.prisma.repoCodeSymbol.createMany({
                data: parsed.symbols.map((s) => ({
                  fileId: fileRecord.id,
                  repositoryId: repo.id,
                  projectId: repo.projectId,
                  filePath: blob.path,
                  name: s.name,
                  kind: s.kind,
                  signature: s.signature,
                  routeMethod: s.routeMethod,
                  routePath: s.routePath,
                  startLine: s.startLine,
                  endLine: s.endLine,
                })),
              });
            }

            await this.prisma.repoFileDependency.deleteMany({
              where: { sourceFileId: fileRecord.id },
            });
            if (parsed.imports.length > 0) {
              const depRows = parsed.imports.map((rawImp) => {
                const targetPath = resolveImportTarget(
                  blob.path,
                  rawImp,
                  allKnownPaths,
                );
                const targetFile = targetPath ? pathToFile.get(targetPath) : undefined;
                return {
                  sourceFileId: fileRecord.id,
                  targetFileId: targetFile?.id ?? null,
                  repositoryId: repo.id,
                  projectId: repo.projectId,
                  rawImport: rawImp.slice(0, 300),
                  isTestLink: blob.fileType === 'TEST',
                };
              });
              await this.prisma.repoFileDependency.createMany({
                data: depRows,
                skipDuplicates: true,
              });
            }

            pendingChunks.push(
              ...buildEmbeddingChunksForFile({
                filePath: blob.path,
                fileType: blob.fileType,
                content,
                symbols: parsed.symbols,
                docSections: [],
              }),
            );
          } else if (blob.fileType === 'DOC') {
            const sections = parseMarkdownSections(blob.path, content);
            await this.prisma.repoDocSection.deleteMany({
              where: { fileId: fileRecord.id },
            });
            if (sections.length > 0) {
              await this.prisma.repoDocSection.createMany({
                data: sections.map((sec) => {
                  const brokenLinks = sec.linkedPaths.filter(
                    (p) => !isResolvableRepoLink(p, allKnownPaths),
                  );
                  return {
                    fileId: fileRecord.id,
                    repositoryId: repo.id,
                    projectId: repo.projectId,
                    filePath: blob.path,
                    heading: sec.heading,
                    level: sec.level,
                    startLine: sec.startLine,
                    endLine: sec.endLine,
                    content: sec.content,
                    codeSnippetsCount: sec.codeSnippetsCount,
                    linkedPaths: sec.linkedPaths,
                    brokenLinks,
                    sourceCommitSha: headSha || null,
                    isOutdated: false,
                  };
                }),
              });
            }

            pendingChunks.push(
              ...buildEmbeddingChunksForFile({
                filePath: blob.path,
                fileType: blob.fileType,
                content,
                symbols: [],
                docSections: sections,
              }),
            );
          } else if (blob.fileType === 'CONFIG' || blob.fileType === 'WORKFLOW') {
            pendingChunks.push(
              ...buildEmbeddingChunksForFile({
                filePath: blob.path,
                fileType: blob.fileType,
                content,
                symbols: [],
                docSections: [],
              }),
            );
          }
        }
      }

      // Layer 4: Persist & embed changed chunks via Gemini pgvector (Deep Index only)
      let embeddedCount = 0;
      if (isDeep && pendingChunks.length > 0) {
        const affectedFilePaths = Array.from(
          new Set(pendingChunks.map((c) => c.filePath)),
        );
        const existingChunks = await this.prisma.repoEmbeddingChunk.findMany({
          where: { repositoryId: repo.id, filePath: { in: affectedFilePaths } },
          select: { id: true, contentHash: true },
        });
        const existingHashSet = new Set(existingChunks.map((c) => c.contentHash));

        const newChunks = pendingChunks.filter(
          (c) => !existingHashSet.has(c.contentHash),
        );
        const newHashes = new Set(pendingChunks.map((c) => c.contentHash));

        const staleChunkIds = existingChunks
          .filter((c) => !newHashes.has(c.contentHash))
          .map((c) => c.id);
        if (staleChunkIds.length > 0) {
          await this.prisma.repoEmbeddingChunk.deleteMany({
            where: { id: { in: staleChunkIds } },
          });
        }

        if (newChunks.length > 0) {
          this.updateSyncProgress(repo.id, {
            stage: 4,
            totalStages: 4,
            stageLabel: 'Generating search embeddings...',
            detail: `${newChunks.length} new code/doc chunk(s)`,
            processedFiles: filesToParse.length,
            totalFiles: filesToParse.length,
          });
          const vectors = await this.embedTexts(
            newChunks.map((c) => c.content),
            'RETRIEVAL_DOCUMENT',
          );

          for (let idx = 0; idx < newChunks.length; idx += 12) {
            const chunkBatch = newChunks.slice(idx, idx + 12);
            const results = await Promise.all(
              chunkBatch.map(async (chunk, offset) => {
                const vec = vectors[idx + offset];
                const created = await this.prisma.repoEmbeddingChunk.create({
                  data: {
                    repositoryId: repo.id,
                    projectId: repo.projectId,
                    chunkType: chunk.chunkType,
                    filePath: chunk.filePath,
                    symbolName: chunk.symbolName,
                    startLine: chunk.startLine,
                    endLine: chunk.endLine,
                    commitSha: headSha || null,
                    content: chunk.content,
                    contentHash: chunk.contentHash,
                  },
                });
                if (!vec) return 0;
                const vecLiteral = `[${vec.join(',')}]`;
                await this.prisma.$executeRaw`
                  UPDATE "RepoEmbeddingChunk"
                  SET "embedding" = ${vecLiteral}::vector
                  WHERE "id" = ${created.id}
                `;
                return 1;
              }),
            );
            for (const count of results) embeddedCount += count;
          }
        }
      }

      this.updateSyncProgress(repo.id, {
        stage: 4,
        totalStages: 4,
        stageLabel: 'Discovering automated tests...',
        detail: `${activeFiles.filter((f) => f.fileType === 'TEST').length} test file(s)`,
      });

      const frameworkContext = await this.syncTestProfile(
        repo.id,
        repo.projectId,
        effectiveUserId,
        activeFiles,
        params.explicitToken,
      );

      let discoveredTotal = 0;
      if (frameworkContext) {
        await this.syncDiscoveredTests({
          repositoryId: repo.id,
          projectId: repo.projectId,
          userId: effectiveUserId,
          owner: repo.owner,
          repoName: repo.repo,
          branch: targetBranch,
          commitSha: headSha || 'HEAD',
          activeFiles,
          changedTestContents: parsedTestContents,
          removedPaths,
          isCompleteScan: treeScanOk && !usedIncremental,
          frameworkContext,
          explicitToken: params.explicitToken,
        });
        discoveredTotal = await this.prisma.discoveredTestCase.count({
          where: { repositoryId: repo.id },
        });
      }

      const now = new Date();
      await this.prisma.repositoryConnection.update({
        where: { id: repo.id },
        data: {
          indexedCommitSha: headSha || repo.indexedCommitSha,
          indexedBranch: defaultBranch,
          lastIndexedAt: now,
          indexingStatus: 'INDEXED',
          indexingError: null,
        },
      });

      this.updateSyncProgress(repo.id, {
        status: 'completed',
        stage: 4,
        totalStages: 4,
        stageLabel: 'Sync complete',
        detail: `${activeFiles.length} indexed file(s) · ${discoveredTotal} discovered test(s)`,
        processedFiles: filesToParse.length,
        totalFiles: filesToParse.length,
        discoveredTests: discoveredTotal,
        error: null,
        completedAt: now.toISOString(),
      });

      return {
        repositoryId: repo.id,
        fullName: repo.fullName,
        mode: usedIncremental ? 'incremental' : 'full',
        indexedCommitSha: headSha || null,
        filesProcessed: filesToParse.length,
        removedFiles: removedPaths.length,
        embeddedChunks: embeddedCount,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Repository indexing failed';
      await this.prisma.repositoryConnection.update({
        where: { id: repo.id },
        data: { indexingStatus: 'FAILED', indexingError: msg.slice(0, 500) },
      });
      this.updateSyncProgress(repo.id, {
        status: 'failed',
        stageLabel: 'Sync failed',
        error: msg.slice(0, 300),
        completedAt: new Date().toISOString(),
      });
      throw err;
    }
  }

  private async syncBranchesAndTags(
    repositoryId: string,
    projectId: string,
    userId: string,
    baseUrl: string,
    defaultBranch: string,
    explicitToken?: string | null,
  ) {
    const [branchesRes, tagsRes] = await Promise.all([
      this.githubService.fetchGitHubApi(userId, `${baseUrl}/branches?per_page=100`, {
        explicitToken,
      }),
      this.githubService.fetchGitHubApi(userId, `${baseUrl}/tags?per_page=50`, {
        explicitToken,
      }),
    ]);

    if (branchesRes.response.ok) {
      const branches = (await branchesRes.response.json()) as {
        name: string;
        protected?: boolean;
        commit?: { sha?: string };
      }[];
      for (let i = 0; i < branches.length; i += 15) {
        const batch = branches.slice(i, i + 15);
        await Promise.all(
          batch.map((b) =>
            this.prisma.repoBranch.upsert({
              where: { repositoryId_name: { repositoryId, name: b.name } },
              update: {
                commitSha: b.commit?.sha ?? '',
                isProtected: Boolean(b.protected),
                isDefault: b.name === defaultBranch,
              },
              create: {
                repositoryId,
                projectId,
                name: b.name,
                commitSha: b.commit?.sha ?? '',
                isProtected: Boolean(b.protected),
                isDefault: b.name === defaultBranch,
              },
            }),
          ),
        );
      }
    }

    if (tagsRes.response.ok) {
      const tags = (await tagsRes.response.json()) as {
        name: string;
        commit?: { sha?: string };
      }[];
      for (let i = 0; i < tags.length; i += 15) {
        const batch = tags.slice(i, i + 15);
        await Promise.all(
          batch.map((t) =>
            this.prisma.repoTag.upsert({
              where: { repositoryId_name: { repositoryId, name: t.name } },
              update: { commitSha: t.commit?.sha ?? '' },
              create: {
                repositoryId,
                projectId,
                name: t.name,
                commitSha: t.commit?.sha ?? '',
              },
            }),
          ),
        );
      }
    }
  }

  private async syncIssues(
    repositoryId: string,
    projectId: string,
    userId: string,
    baseUrl: string,
    explicitToken?: string | null,
  ) {
    const res = await this.githubService.fetchGitHubApi(
      userId,
      `${baseUrl}/issues?state=all&per_page=30`,
      { explicitToken },
    );
    if (!res.response.ok) return;

    const rawIssues = (await res.response.json()) as {
      number: number;
      title: string;
      state: string;
      html_url: string;
      comments?: number;
      body?: string | null;
      user?: { login?: string };
      labels?: { name?: string }[];
      pull_request?: unknown;
    }[];

    const issuesOnly = rawIssues.filter((iss) => !iss.pull_request);
    for (let i = 0; i < issuesOnly.length; i += 15) {
      const batch = issuesOnly.slice(i, i + 15);
      await Promise.all(
        batch.map((iss) => {
          const labels = (iss.labels ?? [])
            .map((l) => l.name)
            .filter((n): n is string => Boolean(n));
          return this.prisma.repoIssue.upsert({
            where: { repositoryId_issueNumber: { repositoryId, issueNumber: iss.number } },
            update: {
              title: iss.title,
              state: iss.state,
              author: iss.user?.login ?? null,
              labels,
              commentsCount: iss.comments ?? 0,
              htmlUrl: iss.html_url,
              body: iss.body?.slice(0, 4000) ?? null,
            },
            create: {
              repositoryId,
              projectId,
              issueNumber: iss.number,
              title: iss.title,
              state: iss.state,
              author: iss.user?.login ?? null,
              labels,
              commentsCount: iss.comments ?? 0,
              htmlUrl: iss.html_url,
              body: iss.body?.slice(0, 4000) ?? null,
            },
          });
        }),
      );
    }
  }

  private async syncCommits(
    repositoryId: string,
    projectId: string,
    userId: string,
    baseUrl: string,
    defaultBranch: string,
    explicitToken?: string | null,
  ) {
    const res = await this.githubService.fetchGitHubApi(
      userId,
      `${baseUrl}/commits?sha=${encodeURIComponent(defaultBranch)}&per_page=25`,
      { explicitToken },
    );
    if (!res.response.ok) return;

    const rawCommits = (await res.response.json()) as Array<{
      sha: string;
      html_url: string;
      commit?: {
        message?: string;
        author?: { name?: string; email?: string; date?: string };
      };
      author?: { login?: string };
    }>;

    for (let i = 0; i < rawCommits.length; i += 15) {
      const batch = rawCommits.slice(i, i + 15);
      await Promise.all(
        batch.map((c) =>
          this.prisma.repoCommit.upsert({
            where: { repositoryId_sha: { repositoryId, sha: c.sha } },
            update: {
              message: (c.commit?.message ?? '').slice(0, 1000),
              author: c.author?.login ?? c.commit?.author?.name ?? null,
              authorEmail: c.commit?.author?.email ?? null,
              branch: defaultBranch,
              htmlUrl: c.html_url,
              committedAt: c.commit?.author?.date
                ? new Date(c.commit.author.date)
                : null,
            },
            create: {
              repositoryId,
              projectId,
              sha: c.sha,
              message: (c.commit?.message ?? '').slice(0, 1000),
              author: c.author?.login ?? c.commit?.author?.name ?? null,
              authorEmail: c.commit?.author?.email ?? null,
              branch: defaultBranch,
              htmlUrl: c.html_url,
              committedAt: c.commit?.author?.date
                ? new Date(c.commit.author.date)
                : null,
            },
          }),
        ),
      );
    }
  }

  private async syncTestProfile(
    repositoryId: string,
    projectId: string,
    userId: string,
    activeFiles: Array<{ id: string; path: string; fileType: RepoFileType }>,
    explicitToken?: string | null,
  ) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: { owner: true, repo: true },
    });
    if (!repo) return;

    const paths = activeFiles.map((f) => f.path);
    const lowerSet = new Set(paths.map((p) => p.toLowerCase()));
    const testFiles = activeFiles.filter((f) => f.fileType === 'TEST');
    const ciWorkflows = paths.filter((p) =>
      /^\.github\/workflows\/.+\.(ya?ml)$/i.test(p),
    );
    const configFiles = paths.filter((p) =>
      /(package\.json|jest\.config\.|vitest\.config\.|playwright\.config\.|cypress\.config\.|pytest\.ini|pyproject\.toml|docker-compose)/i.test(
        p,
      ),
    );
    const testDirectories = Array.from(
      new Set(
        testFiles
          .map((f) => f.path.split('/').slice(0, -1).join('/') || '.')
          .filter(Boolean),
      ),
    ).slice(0, 25);

    const languages = new Set<string>();
    const frameworks = new Set<string>();
    const requiredServices = new Set<string>();
    const reportFormats = new Set<string>();
    const testEnvironments = new Set<string>(['Local']);
    if (ciWorkflows.length > 0) testEnvironments.add('GitHub Actions CI');

    let packageManager: string | null = null;
    if (lowerSet.has('pnpm-lock.yaml')) packageManager = 'pnpm';
    else if (lowerSet.has('yarn.lock')) packageManager = 'yarn';
    else if (lowerSet.has('package-lock.json')) packageManager = 'npm';
    else if (lowerSet.has('bun.lockb') || lowerSet.has('bun.lock')) {
      packageManager = 'bun';
    }

    let runtimeVersions: string | null = null;
    let scriptsJson: Record<string, string> = {};
    const testCommands: Record<string, string> = {};
    let dependenciesJson: {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    } = { dependencies: {}, devDependencies: {} };

    const rootPkg = paths.find((p) => p === 'package.json') ??
      paths.find((p) => p.endsWith('/package.json'));
    if (rootPkg) {
      const pkgText = await this.githubService.fetchRawRepoFile(
        userId,
        repo.owner,
        repo.repo,
        rootPkg,
        explicitToken,
      );
      if (pkgText) {
        try {
          const parsed = JSON.parse(pkgText) as {
            engines?: { node?: string; npm?: string; pnpm?: string };
            scripts?: Record<string, string>;
            dependencies?: Record<string, string>;
            devDependencies?: Record<string, string>;
          };
          if (parsed.engines?.node) {
            runtimeVersions = `Node.js ${parsed.engines.node}`;
          }
          scriptsJson = parsed.scripts ?? {};
          const pmRun = packageManager && packageManager !== 'npm' ? packageManager : 'npm run';
          for (const [k, v] of Object.entries(scriptsJson)) {
            if (/test|spec|e2e|playwright|cypress|vitest|jest|lint|check/i.test(k) || /vitest|jest|playwright|cypress/i.test(v)) {
              testCommands[k] = k === 'test' ? `${packageManager ?? 'npm'} test` : `${pmRun} ${k}`;
            }
          }
          dependenciesJson = {
            dependencies: parsed.dependencies ?? {},
            devDependencies: parsed.devDependencies ?? {},
          };
          const allDeps = {
            ...dependenciesJson.dependencies,
            ...dependenciesJson.devDependencies,
          };
          if (allDeps.typescript) languages.add('TypeScript');
          if (allDeps.vitest) frameworks.add('Vitest');
          if (allDeps.jest || allDeps['@nestjs/testing']) frameworks.add('Jest');
          if (allDeps.mocha) frameworks.add('Mocha');
          if (allDeps['@playwright/test'] || allDeps.playwright) {
            frameworks.add('Playwright');
          }
          if (allDeps.cypress) frameworks.add('Cypress');
          if (allDeps.supertest) frameworks.add('Supertest');
          if (allDeps.newman) frameworks.add('Newman / Postman');
          if (allDeps.appium) frameworks.add('Appium');
          if (allDeps['@testing-library/react']) {
            frameworks.add('React Testing Library');
          }
          if (allDeps.eslint || allDeps.oxlint) frameworks.add('Linter');
          if (allDeps.prisma || allDeps['@prisma/client']) {
            requiredServices.add('PostgreSQL / Prisma');
          }
          if (allDeps.ioredis || allDeps.redis || allDeps.bullmq) {
            requiredServices.add('Redis');
          }
          if (allDeps['jest-junit'] || JSON.stringify(scriptsJson).includes('junit')) {
            reportFormats.add('JUnit XML');
          }
        } catch {
          // ignore malformed package.json
        }
      }
    }

    const envExamplePath = paths.find((p) => /(^|\/)\.env\.(example|sample|test)$/i.test(p));
    const envExampleVars: string[] = [];
    if (envExamplePath) {
      const envText = await this.githubService.fetchRawRepoFile(
        userId,
        repo.owner,
        repo.repo,
        envExamplePath,
        explicitToken,
      );
      if (envText) {
        for (const line of envText.split('\n')) {
          const m = line.trim().match(/^([A-Z][A-Z0-9_]{1,60})=/);
          if (m && !envExampleVars.includes(m[1])) {
            envExampleVars.push(m[1]);
          }
        }
      }
    }

    for (const p of paths) {
      const lp = p.toLowerCase();
      if (lp.endsWith('.ts') || lp.endsWith('.tsx')) languages.add('TypeScript');
      else if (lp.endsWith('.js') || lp.endsWith('.jsx')) languages.add('JavaScript');
      else if (lp.endsWith('.py')) languages.add('Python');
      else if (lp.endsWith('.go')) languages.add('Go');
      if (lp.includes('vitest.config')) frameworks.add('Vitest');
      if (lp.includes('jest.config')) frameworks.add('Jest');
      if (lp.includes('playwright.config')) frameworks.add('Playwright');
      if (lp.includes('cypress.config')) frameworks.add('Cypress');
      if (lp.includes('k6') || lp.includes('loadtest')) frameworks.add('k6');
      if (lp.includes('semgrep')) frameworks.add('Semgrep');
      if (lp.includes('maestro')) frameworks.add('Maestro');
      if (lp.includes('pytest') || lp.endsWith('pyproject.toml')) {
        frameworks.add('pytest');
      }
      if (lp.includes('docker-compose')) requiredServices.add('Docker Compose');
    }
    if (frameworks.has('Vitest') || frameworks.has('Jest')) reportFormats.add('JSON');
    if (frameworks.has('Playwright')) reportFormats.add('HTML Report');

    const existingProfile = await this.prisma.repoTestProfile.findUnique({
      where: { repositoryId },
      select: { isVerified: true, setupInstructions: true, cleanupInstructions: true },
    });

    const defaultSetup = [
      packageManager ? `Install dependencies: ${packageManager} install` : 'Install dependencies',
      requiredServices.size > 0
        ? `Start required services: ${Array.from(requiredServices).join(', ')}`
        : null,
      envExampleVars.length > 0
        ? `Configure test env vars from ${envExamplePath}`
        : null,
    ]
      .filter(Boolean)
      .join('\n');

    await this.prisma.repoTestProfile.upsert({
      where: { repositoryId },
      update: {
        languages: Array.from(languages),
        frameworks: Array.from(frameworks),
        packageManager,
        runtimeVersions,
        scriptsJson,
        ...(existingProfile?.isVerified ? {} : { testCommands }),
        dependenciesJson,
        testFilesCount: testFiles.length,
        testDirectories,
        configFiles: configFiles.slice(0, 30),
        ciWorkflows: ciWorkflows.slice(0, 20),
        envExampleVars: envExampleVars.slice(0, 40),
        requiredServices: Array.from(requiredServices),
        testEnvironments: Array.from(testEnvironments),
        reportFormats: Array.from(reportFormats),
        ...(existingProfile?.setupInstructions ? {} : { setupInstructions: defaultSetup || null }),
      },
      create: {
        repositoryId,
        projectId,
        languages: Array.from(languages),
        frameworks: Array.from(frameworks),
        packageManager,
        runtimeVersions,
        scriptsJson,
        testCommands,
        dependenciesJson,
        testFilesCount: testFiles.length,
        testDirectories,
        configFiles: configFiles.slice(0, 30),
        ciWorkflows: ciWorkflows.slice(0, 20),
        envExampleVars: envExampleVars.slice(0, 40),
        requiredServices: Array.from(requiredServices),
        testEnvironments: Array.from(testEnvironments),
        reportFormats: Array.from(reportFormats),
        setupInstructions: defaultSetup || null,
      },
    });

    return {
      dependencies: {
        ...dependenciesJson.dependencies,
        ...dependenciesJson.devDependencies,
      },
      configFiles,
      scripts: scriptsJson,
    } satisfies RepoTestFrameworkContext;
  }

  /**
   * Explicit on-demand test detection scan for a connected repository:
   * scans the full default branch tree for test/config/workflow files without
   * being capped by general source-file limits, refreshes RepoTestProfile,
   * and populates DiscoveredTestCase + DiscoveredTestCaseVersion.
   */
  async detectRepositoryTests(userId: string, repositoryId: string) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      include: { project: { select: { id: true, ownerId: true } } },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const effectiveUserId = userId || repo.project.ownerId || '';
    const branch = repo.defaultBranch || 'main';

    const treeAttempt = await this.githubService.fetchGitHubApi(
      effectiveUserId,
      githubEndpoints.tree(repo.owner, repo.repo, branch, true),
    );
    if (!treeAttempt.response.ok) {
      throw new NotFoundException(
        `Unable to read GitHub file tree for ${repo.fullName} (${branch}).`,
      );
    }

    const treeJson = (await treeAttempt.response.json()) as {
      sha?: string;
      tree?: { path: string; type: string; sha: string; size?: number }[];
    };
    const commitSha = treeJson.sha || repo.indexedCommitSha || 'HEAD';

    const relevantBlobs = (treeJson.tree ?? [])
      .filter(
        (n) =>
          n.type === 'blob' && !shouldIgnoreRepoPath(n.path, n.size ?? 0),
      )
      .map((n) => ({
        path: n.path,
        sha: n.sha,
        size: n.size ?? 0,
        fileType: classifyRepoFile(n.path),
        extension: getFileExtension(n.path),
      }))
      .filter(
        (b) =>
          isTestRepoPath(b.path) ||
          b.fileType === 'TEST' ||
          b.fileType === 'CONFIG' ||
          b.fileType === 'WORKFLOW',
      );

    for (let i = 0; i < relevantBlobs.length; i += 15) {
      const batch = relevantBlobs.slice(i, i + 15);
      await Promise.all(
        batch.map((blob) =>
          this.prisma.repoIndexedFile.upsert({
            where: {
              repositoryId_path: { repositoryId: repo.id, path: blob.path },
            },
            update: {
              extension: blob.extension,
              fileType: blob.fileType,
              sha: blob.sha,
              sizeBytes: blob.size,
              lastCommitSha: commitSha,
              isDeleted: false,
            },
            create: {
              repositoryId: repo.id,
              projectId: repo.projectId,
              path: blob.path,
              extension: blob.extension,
              fileType: blob.fileType,
              sha: blob.sha,
              sizeBytes: blob.size,
              lastCommitSha: commitSha,
              isDeleted: false,
            },
          }),
        ),
      );
    }

    const activeFiles = await this.prisma.repoIndexedFile.findMany({
      where: { repositoryId: repo.id, isDeleted: false },
      select: { id: true, path: true, fileType: true },
    });

    const frameworkContext = await this.syncTestProfile(
      repo.id,
      repo.projectId,
      effectiveUserId,
      activeFiles,
    );

    const testPaths = relevantBlobs
      .filter((b) => isTestRepoPath(b.path) || b.fileType === 'TEST')
      .map((b) => b.path);

    const contentsMap = new Map<string, string>();
    for (let i = 0; i < testPaths.length; i += 8) {
      const batch = testPaths.slice(i, i + 8);
      const fetched = await Promise.all(
        batch.map((filePath) =>
          this.githubService.fetchRawRepoFile(
            effectiveUserId,
            repo.owner,
            repo.repo,
            filePath,
            undefined,
            branch,
          ),
        ),
      );
      batch.forEach((p, idx) => {
        if (fetched[idx]) contentsMap.set(p, fetched[idx]!);
      });
    }

    const discoveredCount = frameworkContext
      ? await this.syncDiscoveredTests({
          repositoryId: repo.id,
          projectId: repo.projectId,
          userId: effectiveUserId,
          owner: repo.owner,
          repoName: repo.repo,
          branch,
          commitSha,
          activeFiles,
          changedTestContents: contentsMap,
          removedPaths: [],
          isCompleteScan: true,
          frameworkContext,
        })
      : 0;

    const profile = await this.prisma.repoTestProfile.findUnique({
      where: { repositoryId: repo.id },
      select: { frameworks: true, packageManager: true },
    });

    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      branch,
      testFilesCount: testPaths.length,
      discoveredCount,
      frameworks: profile?.frameworks ?? [],
      packageManager: profile?.packageManager ?? null,
    };
  }

  /**
   * Lightweight branch-only test discovery for non-default branch pushes so
   * feature branch test changes are tracked without altering main code index.
   */
  async syncBranchDiscoveredTests(params: {
    repositoryId: string;
    userId?: string | null;
    branch: string;
    afterSha?: string | null;
    explicitToken?: string | null;
  }) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: params.repositoryId },
      include: {
        project: { select: { ownerId: true } },
        testProfile: true,
      },
    });
    if (!repo) return { processedFiles: 0, discoveredTests: 0 };

    const userId = params.userId || repo.project.ownerId || '';
    const ref = params.afterSha?.trim() || params.branch;
    const treeAttempt = await this.githubService.fetchGitHubApi(
      userId,
      githubEndpoints.tree(repo.owner, repo.repo, ref, true),
      { explicitToken: params.explicitToken },
    );
    if (!treeAttempt.response.ok) {
      return { processedFiles: 0, discoveredTests: 0 };
    }

    const treeJson = (await treeAttempt.response.json()) as {
      sha?: string;
      tree?: { path: string; type: string; sha: string; size?: number }[];
    };
    const commitSha = params.afterSha?.trim() || treeJson.sha || 'HEAD';
    const testPaths = (treeJson.tree ?? [])
      .filter(
        (n) =>
          n.type === 'blob' &&
          !shouldIgnoreRepoPath(n.path, n.size ?? 0) &&
          isTestRepoPath(n.path),
      )
      .map((n) => n.path);

    const activeTestFiles = testPaths.map((p) => ({
      id: p,
      path: p,
      fileType: 'TEST' as RepoFileType,
    }));

    const depsJson = (repo.testProfile?.dependenciesJson as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    } | null) ?? { dependencies: {}, devDependencies: {} };

    const frameworkContext: RepoTestFrameworkContext = {
      dependencies: {
        ...(depsJson.dependencies ?? {}),
        ...(depsJson.devDependencies ?? {}),
      },
      configFiles: repo.testProfile?.configFiles ?? [],
      scripts: (repo.testProfile?.scriptsJson as Record<string, string> | null) ?? {},
    };

    const contentsMap = new Map<string, string>();
    for (let i = 0; i < testPaths.length; i += 8) {
      const batch = testPaths.slice(i, i + 8);
      const fetched = await Promise.all(
        batch.map((filePath) =>
          this.githubService.fetchRawRepoFile(
            userId,
            repo.owner,
            repo.repo,
            filePath,
            params.explicitToken,
            ref,
          ),
        ),
      );
      batch.forEach((p, idx) => {
        if (fetched[idx]) contentsMap.set(p, fetched[idx]!);
      });
    }

    const count = await this.syncDiscoveredTests({
      repositoryId: repo.id,
      projectId: repo.projectId,
      userId,
      owner: repo.owner,
      repoName: repo.repo,
      branch: params.branch,
      commitSha,
      activeFiles: activeTestFiles,
      changedTestContents: contentsMap,
      removedPaths: [],
      isCompleteScan: true,
      frameworkContext,
      explicitToken: params.explicitToken,
    });

    return { processedFiles: contentsMap.size, discoveredTests: count };
  }

  private async syncDiscoveredTests(params: {
    repositoryId: string;
    projectId: string;
    userId: string;
    owner: string;
    repoName: string;
    branch: string;
    commitSha: string;
    activeFiles: Array<{ id: string; path: string; fileType: RepoFileType }>;
    changedTestContents: Map<string, string>;
    removedPaths: string[];
    isCompleteScan: boolean;
    frameworkContext: RepoTestFrameworkContext;
    explicitToken?: string | null;
  }): Promise<number> {
    const activeTestFiles = params.activeFiles.filter((f) => f.fileType === 'TEST');
    const activeTestPathSet = new Set(activeTestFiles.map((f) => f.path));

    if (params.removedPaths.length > 0) {
      await this.prisma.discoveredTestCaseVersion.updateMany({
        where: {
          repositoryId: params.repositoryId,
          branch: params.branch,
          isLatestOnBranch: true,
          filePath: { in: params.removedPaths },
        },
        data: { isDeletedInBranch: true },
      });
    }

    const existingBranchVersionsCount =
      await this.prisma.discoveredTestCaseVersion.count({
        where: {
          repositoryId: params.repositoryId,
          branch: params.branch,
          isLatestOnBranch: true,
          isDeletedInBranch: false,
        },
      });

    // Backfill all active test files if this branch has not been discovered yet
    const contentsToParse = new Map(params.changedTestContents);
    if (existingBranchVersionsCount === 0 && activeTestFiles.length > 0) {
      const missingPaths = activeTestFiles
        .map((f) => f.path)
        .filter((p) => !contentsToParse.has(p));

      for (let i = 0; i < missingPaths.length; i += 8) {
        const batch = missingPaths.slice(i, i + 8);
        const contents = await Promise.all(
          batch.map((filePath) =>
            this.githubService.fetchRawRepoFile(
              params.userId,
              params.owner,
              params.repoName,
              filePath,
              params.explicitToken,
            ),
          ),
        );
        batch.forEach((p, idx) => {
          if (contents[idx]) contentsToParse.set(p, contents[idx]!);
        });
      }
    }

    if (contentsToParse.size === 0 && !params.isCompleteScan) {
      return 0;
    }

    const existingCanonicals = await this.prisma.discoveredTestCase.findMany({
      where: { repositoryId: params.repositoryId },
      select: {
        id: true,
        externalKey: true,
        currentTitle: true,
        currentFilePath: true,
        currentSuitePath: true,
      },
    });
    const canonicalByKey = new Map(
      existingCanonicals.map((c) => [c.externalKey, c]),
    );

    let discoveredCount = 0;
    const now = new Date();

    for (const [filePath, content] of contentsToParse.entries()) {
      const extraction = extractDiscoveredTestsFromFile({
        filePath,
        content,
        context: params.frameworkContext,
      });

      const currentFileVersions =
        await this.prisma.discoveredTestCaseVersion.findMany({
          where: {
            repositoryId: params.repositoryId,
            branch: params.branch,
            filePath,
            isLatestOnBranch: true,
            isDeletedInBranch: false,
          },
          select: {
            id: true,
            discoveredTestCaseId: true,
            title: true,
            suitePath: true,
          },
        });

      const extractedKeys = new Set(extraction.tests.map((t) => t.fingerprint));
      const matchedTestIdsInFile = new Set<string>();

      for (const item of extraction.tests) {
        let canonical = canonicalByKey.get(item.fingerprint);

        // Identity reconciliation for minor renames inside same file + suite when unmatched
        if (!canonical) {
          const suiteJoined = item.suitePath.join(' > ');
          const unmatchedSameSuite = currentFileVersions.filter(
            (v) =>
              v.suitePath.join(' > ') === suiteJoined &&
              !matchedTestIdsInFile.has(v.discoveredTestCaseId),
          );
          if (unmatchedSameSuite.length === 1) {
            const candidate = existingCanonicals.find(
              (c) => c.id === unmatchedSameSuite[0].discoveredTestCaseId,
            );
            if (candidate && !extractedKeys.has(candidate.externalKey)) {
              canonical = candidate;
            }
          }
        }

        if (!canonical) {
          const created = await this.prisma.discoveredTestCase.create({
            data: {
              projectId: params.projectId,
              repositoryId: params.repositoryId,
              externalKey: item.fingerprint,
              currentTitle: item.title,
              currentFilePath: filePath,
              currentSuitePath: item.suitePath,
              fullTitle: item.fullTitle,
              framework: item.framework,
              frameworkConfidence: item.frameworkConfidence,
              testCategory: item.testCategory,
              currentModifier: item.modifier,
              currentLineNumber: item.lineNumber,
              currentEndLine: item.endLine,
              lastSeenBranch: params.branch,
              lastSeenCommitSha: params.commitSha || null,
              isParameterized: item.isParameterized,
              lastDiscoveredAt: now,
            },
            select: {
              id: true,
              externalKey: true,
              currentTitle: true,
              currentFilePath: true,
              currentSuitePath: true,
            },
          });
          canonical = created;
          canonicalByKey.set(item.fingerprint, created);
        } else {
          await this.prisma.discoveredTestCase.update({
            where: { id: canonical.id },
            data: {
              currentTitle: item.title,
              currentFilePath: filePath,
              currentSuitePath: item.suitePath,
              fullTitle: item.fullTitle,
              framework: item.framework,
              frameworkConfidence: item.frameworkConfidence,
              testCategory: item.testCategory,
              currentModifier: item.modifier,
              currentLineNumber: item.lineNumber,
              currentEndLine: item.endLine,
              lastSeenBranch: params.branch,
              lastSeenCommitSha: params.commitSha || null,
              isParameterized: item.isParameterized,
              lastDiscoveredAt: now,
            },
          });
        }

        matchedTestIdsInFile.add(canonical.id);

        await this.prisma.discoveredTestCaseVersion.updateMany({
          where: {
            discoveredTestCaseId: canonical.id,
            branch: params.branch,
            isLatestOnBranch: true,
          },
          data: { isLatestOnBranch: false },
        });

        await this.prisma.discoveredTestCaseVersion.upsert({
          where: {
            discoveredTestCaseId_branch_commitSha: {
              discoveredTestCaseId: canonical.id,
              branch: params.branch,
              commitSha: params.commitSha || 'HEAD',
            },
          },
          update: {
            title: item.title,
            filePath,
            suitePath: item.suitePath,
            fullTitle: item.fullTitle,
            framework: item.framework,
            testCategory: item.testCategory,
            lineNumber: item.lineNumber,
            endLine: item.endLine,
            modifier: item.modifier,
            isLatestOnBranch: true,
            isDeletedInBranch: false,
            discoveredAt: now,
          },
          create: {
            discoveredTestCaseId: canonical.id,
            repositoryId: params.repositoryId,
            branch: params.branch,
            commitSha: params.commitSha || 'HEAD',
            title: item.title,
            filePath,
            suitePath: item.suitePath,
            fullTitle: item.fullTitle,
            framework: item.framework,
            testCategory: item.testCategory,
            lineNumber: item.lineNumber,
            endLine: item.endLine,
            modifier: item.modifier,
            isLatestOnBranch: true,
            isDeletedInBranch: false,
            discoveredAt: now,
          },
        });

        discoveredCount += 1;
      }

      // Mark disappeared tests inside this file on THIS branch only
      const disappearedIds = currentFileVersions
        .filter((v) => !matchedTestIdsInFile.has(v.discoveredTestCaseId))
        .map((v) => v.id);
      if (disappearedIds.length > 0) {
        await this.prisma.discoveredTestCaseVersion.updateMany({
          where: { id: { in: disappearedIds } },
          data: { isDeletedInBranch: true },
        });
      }
    }

    // Only mark deleted files in this branch after a verified complete tree scan
    if (params.isCompleteScan && activeTestPathSet.size > 0) {
      await this.prisma.discoveredTestCaseVersion.updateMany({
        where: {
          repositoryId: params.repositoryId,
          branch: params.branch,
          isLatestOnBranch: true,
          isDeletedInBranch: false,
          filePath: { notIn: Array.from(activeTestPathSet) },
        },
        data: { isDeletedInBranch: true },
      });
    }

    return discoveredCount;
  }

  private async syncPullRequestDetails(
    repositoryId: string,
    userId: string,
    baseUrl: string,
    explicitToken?: string | null,
  ) {
    const recentPrs = await this.prisma.gitHubPullRequest.findMany({
      where: { repositoryId },
      orderBy: { updatedAt: 'desc' },
      take: 10,
      select: { id: true, prNumber: true },
    });

    await Promise.all(
      recentPrs.map(async (pr) => {
        const [prRes, filesRes, commentsRes, commitsRes] = await Promise.all([
          this.githubService.fetchGitHubApi(
            userId,
            `${baseUrl}/pulls/${pr.prNumber}`,
            { explicitToken },
          ),
          this.githubService.fetchGitHubApi(
            userId,
            `${baseUrl}/pulls/${pr.prNumber}/files?per_page=60`,
            { explicitToken },
          ),
          this.githubService.fetchGitHubApi(
            userId,
            `${baseUrl}/pulls/${pr.prNumber}/comments?per_page=50`,
            { explicitToken },
          ),
          this.githubService.fetchGitHubApi(
            userId,
            `${baseUrl}/pulls/${pr.prNumber}/commits?per_page=20`,
            { explicitToken },
          ),
        ]);

        const prJson = prRes.response.ok
          ? ((await prRes.response.json()) as {
              body?: string | null;
              merged_at?: string | null;
              state?: string;
            })
          : null;
        const changedFiles = filesRes.response.ok
          ? ((await filesRes.response.json()) as { filename: string }[]).map(
              (f) => f.filename,
            )
          : undefined;
        const reviewCommentsCount = commentsRes.response.ok
          ? ((await commentsRes.response.json()) as unknown[]).length
          : undefined;
        const prCommits = commitsRes.response.ok
          ? ((await commitsRes.response.json()) as Array<{
              sha: string;
              commit?: { message?: string; author?: { name?: string } };
            }>).map((c) => ({
              sha: c.sha.slice(0, 7),
              message: (c.commit?.message ?? '').split('\n')[0].slice(0, 140),
              author: c.commit?.author?.name ?? null,
            }))
          : undefined;

        await this.prisma.gitHubPullRequest.update({
          where: { id: pr.id },
          data: {
            ...(prJson?.body !== undefined
              ? { description: prJson.body?.slice(0, 4000) ?? null }
              : {}),
            ...(prJson?.merged_at ? { state: 'merged' } : {}),
            ...(changedFiles
              ? { changedFiles, changedFilesCount: changedFiles.length }
              : {}),
            ...(reviewCommentsCount !== undefined ? { reviewCommentsCount } : {}),
            ...(prCommits ? { commitsJson: prCommits } : {}),
          },
        });
      }),
    );
  }

  async searchProjectContext(params: {
    projectId: string;
    query: string;
    repositoryIds?: string[];
    limit?: number;
  }): Promise<SemanticSearchHit[]> {
    const limit = Math.min(20, Math.max(1, params.limit ?? 8));
    const trimmedQuery = params.query.trim();
    if (!trimmedQuery) return [];

    const [queryVec] = await this.embedTexts([trimmedQuery], 'RETRIEVAL_QUERY');
    const repoFilter =
      params.repositoryIds && params.repositoryIds.length > 0
        ? params.repositoryIds
        : null;

    type RawRow = {
      id: string;
      repositoryId: string;
      repositoryName: string;
      chunkType: EmbeddingChunkType;
      filePath: string;
      symbolName: string | null;
      startLine: number;
      endLine: number;
      commitSha: string | null;
      content: string;
      score: number;
    };

    let rows: RawRow[] = [];

    if (queryVec) {
      const vecLiteral = `[${queryVec.join(',')}]`;
      rows = repoFilter
        ? await this.prisma.$queryRaw<RawRow[]>`
            SELECT
              c."id",
              c."repositoryId",
              r."fullName" AS "repositoryName",
              c."chunkType",
              c."filePath",
              c."symbolName",
              c."startLine",
              c."endLine",
              c."commitSha",
              c."content",
              (1 - (c."embedding" <=> ${vecLiteral}::vector))::float AS "score"
            FROM "RepoEmbeddingChunk" c
            INNER JOIN "RepositoryConnection" r ON r."id" = c."repositoryId"
            WHERE c."projectId" = ${params.projectId}
              AND c."repositoryId" = ANY(${repoFilter})
              AND c."embedding" IS NOT NULL
            ORDER BY c."embedding" <=> ${vecLiteral}::vector
            LIMIT ${limit}
          `
        : await this.prisma.$queryRaw<RawRow[]>`
            SELECT
              c."id",
              c."repositoryId",
              r."fullName" AS "repositoryName",
              c."chunkType",
              c."filePath",
              c."symbolName",
              c."startLine",
              c."endLine",
              c."commitSha",
              c."content",
              (1 - (c."embedding" <=> ${vecLiteral}::vector))::float AS "score"
            FROM "RepoEmbeddingChunk" c
            INNER JOIN "RepositoryConnection" r ON r."id" = c."repositoryId"
            WHERE c."projectId" = ${params.projectId}
              AND c."embedding" IS NOT NULL
            ORDER BY c."embedding" <=> ${vecLiteral}::vector
            LIMIT ${limit}
          `;
    }

    // Fallback to keyword matching if embeddings aren't populated yet
    if (rows.length === 0) {
      const keywords = trimmedQuery
        .split(/\s+/)
        .map((w) => w.replace(/[^a-zA-Z0-9_./-]/g, ''))
        .filter((w) => w.length >= 2)
        .slice(0, 4);

      const fallbackChunks = await this.prisma.repoEmbeddingChunk.findMany({
        where: {
          projectId: params.projectId,
          ...(repoFilter ? { repositoryId: { in: repoFilter } } : {}),
          ...(keywords.length > 0
            ? {
                OR: keywords.flatMap((kw) => [
                  { filePath: { contains: kw, mode: 'insensitive' as const } },
                  { symbolName: { contains: kw, mode: 'insensitive' as const } },
                  { content: { contains: kw, mode: 'insensitive' as const } },
                ]),
              }
            : {}),
        },
        take: limit,
        include: { repository: { select: { fullName: true } } },
      });

      rows = fallbackChunks.map((c) => ({
        id: c.id,
        repositoryId: c.repositoryId,
        repositoryName: c.repository.fullName,
        chunkType: c.chunkType,
        filePath: c.filePath,
        symbolName: c.symbolName,
        startLine: c.startLine,
        endLine: c.endLine,
        commitSha: c.commitSha,
        content: c.content,
        score: 0.5,
      }));
    }

    if (rows.length === 0) return [];

    // Enrich with Layer 2 test links and Layer 3 doc links
    const hitPaths = Array.from(new Set(rows.map((r) => r.filePath)));
    const [testDeps, docSections] = await Promise.all([
      this.prisma.repoFileDependency.findMany({
        where: {
          projectId: params.projectId,
          isTestLink: true,
          targetFile: { path: { in: hitPaths } },
        },
        select: {
          sourceFile: { select: { path: true } },
          targetFile: { select: { path: true } },
        },
      }),
      this.prisma.repoDocSection.findMany({
        where: {
          projectId: params.projectId,
          linkedPaths: { hasSome: hitPaths },
        },
        select: { filePath: true, heading: true, linkedPaths: true },
      }),
    ]);

    return rows.map((row) => {
      const relatedTests = Array.from(
        new Set(
          testDeps
            .filter((d) => d.targetFile?.path === row.filePath)
            .map((d) => d.sourceFile.path),
        ),
      );
      const relatedDocs = Array.from(
        new Set(
          docSections
            .filter((sec) => sec.linkedPaths.includes(row.filePath))
            .map((sec) => `${sec.filePath} (${sec.heading})`),
        ),
      );
      return {
        ...row,
        relatedTests,
        relatedDocs,
      };
    });
  }

  async getRepositoryIntelligence(userId: string, repositoryId: string) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      include: { project: { select: { id: true, code: true, name: true } } },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    // Check remote HEAD SHA to report whether local index is on latest commit
    let remoteHeadSha: string | null = null;
    try {
      const headAttempt = await this.githubService.fetchGitHubApi(
        userId,
        githubEndpoints.branch(repo.owner, repo.repo, repo.defaultBranch),
      );
      if (headAttempt.response.ok) {
        const json = (await headAttempt.response.json()) as {
          commit?: { sha?: string };
        };
        remoteHeadSha = json.commit?.sha ?? null;
      }
    } catch {
      // ignore if offline / token expired
    }

    const [
      fileCounts,
      files,
      symbols,
      testLinks,
      docSections,
      branches,
      tags,
      issues,
      chunkCount,
    ] = await Promise.all([
      this.prisma.repoIndexedFile.groupBy({
        by: ['fileType'],
        where: { repositoryId, isDeleted: false },
        _count: { _all: true },
      }),
      this.prisma.repoIndexedFile.findMany({
        where: { repositoryId, isDeleted: false },
        orderBy: [{ fileType: 'asc' }, { path: 'asc' }],
        select: {
          id: true,
          path: true,
          extension: true,
          fileType: true,
          lastCommitSha: true,
          updatedAt: true,
        },
      }),
      this.prisma.repoCodeSymbol.findMany({
        where: { repositoryId },
        orderBy: [{ kind: 'asc' }, { filePath: 'asc' }, { startLine: 'asc' }],
      }),
      this.prisma.repoFileDependency.findMany({
        where: { repositoryId, isTestLink: true, targetFileId: { not: null } },
        select: {
          sourceFile: { select: { path: true } },
          targetFile: { select: { path: true } },
        },
      }),
      this.prisma.repoDocSection.findMany({
        where: { repositoryId },
        orderBy: [{ isOutdated: 'desc' }, { filePath: 'asc' }, { startLine: 'asc' }],
      }),
      this.prisma.repoBranch.findMany({
        where: { repositoryId },
        orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.repoTag.findMany({
        where: { repositoryId },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.repoIssue.findMany({
        where: { repositoryId },
        orderBy: { updatedAt: 'desc' },
        take: 40,
      }),
      this.prisma.repoEmbeddingChunk.count({ where: { repositoryId } }),
    ]);

    const fileTypeSummary = fileCounts.reduce<Record<string, number>>((acc, row) => {
      acc[row.fileType] = row._count._all;
      return acc;
    }, {});

    return {
      repository: repo,
      freshness: {
        indexedCommitSha: repo.indexedCommitSha,
        remoteHeadSha,
        isUpToDate: Boolean(
          repo.indexedCommitSha &&
            remoteHeadSha &&
            repo.indexedCommitSha === remoteHeadSha,
        ),
      },
      summary: {
        totalFiles: Object.values(fileTypeSummary).reduce((a, b) => a + b, 0),
        fileTypes: fileTypeSummary,
        symbolsCount: symbols.length,
        routesCount: symbols.filter((s) => s.kind === 'ROUTE').length,
        modelsCount: symbols.filter((s) => s.kind === 'MODEL').length,
        testMappingsCount: testLinks.length,
        docSectionsCount: docSections.length,
        outdatedDocsCount: docSections.filter((d) => d.isOutdated).length,
        brokenLinksCount: docSections.reduce((sum, d) => sum + d.brokenLinks.length, 0),
        embeddedChunksCount: chunkCount,
      },
      files,
      symbols,
      testMappings: testLinks.map((t) => ({
        testFile: t.sourceFile.path,
        targetFile: t.targetFile?.path ?? null,
      })),
      docSections,
      branches,
      tags,
      issues,
    };
  }
}
