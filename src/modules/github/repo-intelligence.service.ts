import {
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmbeddingChunkType, RepoFileType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { GithubService } from './github.service.js';
import {
  buildEmbeddingChunksForFile,
  classifyRepoFile,
  getFileExtension,
  parseCodeFile,
  parseMarkdownSections,
  resolveImportTarget,
  shouldIgnoreRepoPath,
  type PreparedEmbeddingChunk,
} from './repo-intelligence.parser.js';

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

@Injectable()
export class RepoIntelligenceService {
  private readonly logger = new Logger(RepoIntelligenceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Inject(forwardRef(() => GithubService))
    private readonly githubService: GithubService,
  ) {}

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
    const batchSize = 20;

    for (let i = 0; i < texts.length; i += batchSize) {
      const slice = texts.slice(i, i + batchSize);
      try {
        const res = await fetch(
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

        if (!res.ok) {
          this.logger.warn(`Gemini batchEmbedContents HTTP ${res.status}`);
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

  async indexRepository(params: {
    repositoryId: string;
    userId?: string | null;
    mode?: 'full' | 'incremental';
    beforeSha?: string | null;
    afterSha?: string | null;
    explicitToken?: string | null;
  }) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: params.repositoryId },
      include: { project: { select: { id: true, code: true, name: true, ownerId: true } } },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const effectiveUserId = params.userId || repo.project.ownerId || '';
    const base = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;

    await this.prisma.repositoryConnection.update({
      where: { id: repo.id },
      data: { indexingStatus: 'INDEXING', indexingError: null },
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

      let headSha = params.afterSha?.trim() || '';
      if (!headSha && branchHeadRes.response.ok) {
        const brJson = (await branchHeadRes.response.json()) as {
          commit?: { sha?: string };
        };
        headSha = brJson.commit?.sha ?? '';
      }

      // Sync branches, tags, issues in parallel (best-effort)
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
      const changedBlobs: TreeBlobEntry[] = [];
      const removedPaths: string[] = [];
      let allKnownPaths = new Set<string>();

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

      // Sort changed files by priority and cap per sync pass for Render safety
      changedBlobs.sort(
        (a, b) => FILE_TYPE_PRIORITY[a.fileType] - FILE_TYPE_PRIORITY[b.fileType],
      );
      const filesToParse = changedBlobs
        .filter((b) => b.fileType !== 'OTHER')
        .slice(0, 120);

      // Upsert Layer 1 metadata for all changed blobs
      for (const blob of changedBlobs.slice(0, 500)) {
        await this.prisma.repoIndexedFile.upsert({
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
        });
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
      const changedSourcePaths = new Set<string>();
      const updatedDocPaths = new Set<string>();

      // Process Layer 2 (AST) + Layer 3 (Markdown) for modified/added files
      for (let i = 0; i < filesToParse.length; i += 8) {
        const batch = filesToParse.slice(i, i + 8);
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
            if (blob.fileType === 'SOURCE') {
              changedSourcePaths.add(blob.path);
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
            updatedDocPaths.add(blob.path);
            const sections = parseMarkdownSections(blob.path, content);
            await this.prisma.repoDocSection.deleteMany({
              where: { fileId: fileRecord.id },
            });
            if (sections.length > 0) {
              await this.prisma.repoDocSection.createMany({
                data: sections.map((sec) => {
                  const brokenLinks = sec.linkedPaths.filter(
                    (p) => !allKnownPaths.has(p),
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

      // Layer 3 Freshness Check: flag doc sections whose linked source files changed
      if (changedSourcePaths.size > 0) {
        await this.prisma.repoDocSection.updateMany({
          where: {
            repositoryId: repo.id,
            filePath: { notIn: [...updatedDocPaths] },
            linkedPaths: { hasSome: [...changedSourcePaths] },
          },
          data: { isOutdated: true },
        });
      }

      // Layer 4: Persist & embed changed chunks via Gemini pgvector (skipping unchanged hashes)
      let embeddedCount = 0;
      if (pendingChunks.length > 0) {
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
          const vectors = await this.embedTexts(
            newChunks.map((c) => c.content),
            'RETRIEVAL_DOCUMENT',
          );

          for (let idx = 0; idx < newChunks.length; idx += 1) {
            const chunk = newChunks[idx];
            const vec = vectors[idx];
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
            if (vec) {
              const vecLiteral = `[${vec.join(',')}]`;
              await this.prisma.$executeRaw`
                UPDATE "RepoEmbeddingChunk"
                SET "embedding" = ${vecLiteral}::vector
                WHERE "id" = ${created.id}
              `;
              embeddedCount += 1;
            }
          }
        }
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
      this.githubService.fetchGitHubApi(userId, `${baseUrl}/branches?per_page=40`, {
        explicitToken,
      }),
      this.githubService.fetchGitHubApi(userId, `${baseUrl}/tags?per_page=30`, {
        explicitToken,
      }),
    ]);

    if (branchesRes.response.ok) {
      const branches = (await branchesRes.response.json()) as {
        name: string;
        protected?: boolean;
        commit?: { sha?: string };
      }[];
      for (const b of branches) {
        await this.prisma.repoBranch.upsert({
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
        });
      }
    }

    if (tagsRes.response.ok) {
      const tags = (await tagsRes.response.json()) as {
        name: string;
        commit?: { sha?: string };
      }[];
      for (const t of tags) {
        await this.prisma.repoTag.upsert({
          where: { repositoryId_name: { repositoryId, name: t.name } },
          update: { commitSha: t.commit?.sha ?? '' },
          create: {
            repositoryId,
            projectId,
            name: t.name,
            commitSha: t.commit?.sha ?? '',
          },
        });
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

    for (const iss of rawIssues) {
      if (iss.pull_request) continue;
      const labels = (iss.labels ?? [])
        .map((l) => l.name)
        .filter((n): n is string => Boolean(n));
      await this.prisma.repoIssue.upsert({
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
    }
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
      take: 8,
      select: { id: true, prNumber: true },
    });

    for (const pr of recentPrs) {
      const [filesRes, commentsRes] = await Promise.all([
        this.githubService.fetchGitHubApi(
          userId,
          `${baseUrl}/pulls/${pr.prNumber}/files?per_page=50`,
          { explicitToken },
        ),
        this.githubService.fetchGitHubApi(
          userId,
          `${baseUrl}/pulls/${pr.prNumber}/comments?per_page=50`,
          { explicitToken },
        ),
      ]);

      const changedFiles = filesRes.response.ok
        ? ((await filesRes.response.json()) as { filename: string }[]).map(
            (f) => f.filename,
          )
        : undefined;
      const reviewCommentsCount = commentsRes.response.ok
        ? ((await commentsRes.response.json()) as unknown[]).length
        : undefined;

      if (changedFiles !== undefined || reviewCommentsCount !== undefined) {
        await this.prisma.gitHubPullRequest.update({
          where: { id: pr.id },
          data: {
            ...(changedFiles
              ? { changedFiles, changedFilesCount: changedFiles.length }
              : {}),
            ...(reviewCommentsCount !== undefined ? { reviewCommentsCount } : {}),
          },
        });
      }
    }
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
        `https://api.github.com/repos/${repo.owner}/${repo.repo}/branches/${encodeURIComponent(repo.defaultBranch)}`,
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
        take: 300,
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
        take: 200,
      }),
      this.prisma.repoFileDependency.findMany({
        where: { repositoryId, isTestLink: true, targetFileId: { not: null } },
        take: 100,
        select: {
          sourceFile: { select: { path: true } },
          targetFile: { select: { path: true } },
        },
      }),
      this.prisma.repoDocSection.findMany({
        where: { repositoryId },
        orderBy: [{ isOutdated: 'desc' }, { filePath: 'asc' }, { startLine: 'asc' }],
        take: 120,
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
