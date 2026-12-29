import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { PrRiskLevel } from '@prisma/client';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { ProposeDocPrDto } from './dto/github.dto.js';
import { GithubService } from './github.service.js';
import { RepoIntelligenceService } from './repo-intelligence.service.js';

function sha256(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function isMarkdownPath(filePath: string): boolean {
  return /\.(md|mdx|markdown)$/i.test(filePath.trim());
}

function encodeGitHubPath(filePath: string): string {
  return filePath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

@Injectable()
export class RepoWorkspaceService {
  private readonly logger = new Logger(RepoWorkspaceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly githubService: GithubService,
    private readonly repoIntelligence: RepoIntelligenceService,
  ) {}

  private getGroqConfig() {
    const apiKey =
      this.configService.get<string>('integrations.groqApiKey')?.trim() || '';
    const model =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';
    return { apiKey, model };
  }

  async getFullWorkspace(userId: string, repositoryId: string) {
    const intelligence = await this.repoIntelligence.getRepositoryIntelligence(
      userId,
      repositoryId,
    );

    const [
      repoDetails,
      commits,
      pullRequests,
      workflowRuns,
      testProfile,
      depEdges,
      hubDocuments,
      projectRepositories,
      qaCases,
      qaSuites,
      discoveredVersions,
    ] = await Promise.all([
      this.githubService.getRepoDetails(userId, repositoryId).catch(() => null),
      this.prisma.repoCommit.findMany({
        where: { repositoryId },
        orderBy: [{ committedAt: 'desc' }, { createdAt: 'desc' }],
        take: 40,
      }),
      this.prisma.gitHubPullRequest.findMany({
        where: { repositoryId },
        orderBy: [{ updatedAt: 'desc' }, { prNumber: 'desc' }],
        take: 40,
      }),
      this.prisma.gitHubWorkflowRun.findMany({
        where: { repositoryId },
        orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
        take: 30,
      }),
      this.prisma.repoTestProfile.findUnique({ where: { repositoryId } }),
      this.prisma.repoFileDependency.findMany({
        where: { repositoryId, targetFileId: { not: null } },
        take: 250,
        select: {
          id: true,
          rawImport: true,
          isTestLink: true,
          sourceFile: { select: { path: true, fileType: true } },
          targetFile: { select: { path: true, fileType: true } },
        },
      }),
      this.prisma.document.findMany({
        where: { repositoryId },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          title: true,
          slug: true,
          filePath: true,
          branch: true,
          content: true,
          importedContent: true,
          syncStatus: true,
          prNumber: true,
          prUrl: true,
          prBranch: true,
          prUpdatedAt: true,
          version: true,
          updatedAt: true,
        },
      }),
      this.prisma.repositoryConnection.findMany({
        where: { projectId: intelligence.repository.projectId },
        orderBy: { fullName: 'asc' },
        select: {
          id: true,
          fullName: true,
          defaultBranch: true,
          language: true,
        },
      }),
      this.prisma.qaTestCase.findMany({
        where: {
          projectId: intelligence.repository.projectId,
          OR: [{ repositoryId }, { repositoryId: null }],
        },
        select: {
          id: true,
          code: true,
          title: true,
          testType: true,
          automationStatus: true,
          automatedFilePath: true,
          lastStatus: true,
          lastRunAt: true,
          priority: true,
        },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      }),
      this.prisma.qaTestSuite.findMany({
        where: {
          projectId: intelligence.repository.projectId,
          OR: [{ repositoryId }, { repositoryId: null }],
        },
        select: {
          id: true,
          code: true,
          name: true,
          suiteType: true,
          _count: { select: { cases: true, runs: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 20,
      }),
      this.prisma.discoveredTestCaseVersion.findMany({
        where: {
          repositoryId,
          isLatestOnBranch: true,
          isDeletedInBranch: false,
        },
        include: {
          discoveredTestCase: {
            select: {
              id: true,
              externalKey: true,
              frameworkConfidence: true,
              isParameterized: true,
              qaMappings: {
                where: { isActive: true },
                select: {
                  id: true,
                  mappingType: true,
                  qaTestCase: { select: { id: true, code: true, title: true } },
                },
              },
            },
          },
        },
        orderBy: [{ filePath: 'asc' }, { lineNumber: 'asc' }],
        take: 400,
      }),
    ]);

    // Reconcile any PR_OPEN documents whose GitHub PR was merged/closed
    const openPrDocs = hubDocuments.filter(
      (d) => d.syncStatus === 'PR_OPEN' && d.prNumber,
    );
    if (openPrDocs.length > 0) {
      await Promise.all(
        openPrDocs.map(async (doc) => {
          const matchedPr = pullRequests.find(
            (p) => p.prNumber === doc.prNumber,
          );
          let resolvedState = matchedPr?.state.toLowerCase();
          if (!resolvedState || resolvedState === 'open') {
            try {
              const prRes = await this.githubService.fetchGitHubApi(
                userId,
                `https://api.github.com/repos/${intelligence.repository.owner}/${intelligence.repository.repo}/pulls/${doc.prNumber}`,
              );
              if (prRes.response.ok) {
                const json = (await prRes.response.json()) as {
                  state?: string;
                  merged_at?: string | null;
                };
                resolvedState = json.merged_at
                  ? 'merged'
                  : json.state?.toLowerCase();
              }
            } catch {
              // ignore transient GitHub error
            }
          }
          if (resolvedState === 'merged' || resolvedState === 'closed') {
            const nextStatus = resolvedState === 'merged' ? 'SYNCED' : 'LOCAL';
            doc.syncStatus = nextStatus;
            await this.prisma.document.update({
              where: { id: doc.id },
              data: { syncStatus: nextStatus, prUpdatedAt: new Date() },
            });
          }
        }),
      );
    }

    const inboundCounts = new Map<string, number>();
    const edges = depEdges
      .filter((e) => Boolean(e.targetFile))
      .map((e) => {
        const targetPath = e.targetFile!.path;
        if (!e.isTestLink) {
          inboundCounts.set(
            targetPath,
            (inboundCounts.get(targetPath) ?? 0) + 1,
          );
        }
        return {
          id: e.id,
          sourcePath: e.sourceFile.path,
          sourceType: e.sourceFile.fileType,
          targetPath,
          targetType: e.targetFile!.fileType,
          rawImport: e.rawImport,
          isTestLink: e.isTestLink,
        };
      });

    const topHubs = Array.from(inboundCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([path, dependentsCount]) => ({ path, dependentsCount }));

    const testFiles = intelligence.files.filter((f) => f.fileType === 'TEST');

    return {
      repository: intelligence.repository,
      projectRepositories,
      freshness: intelligence.freshness,
      summary: {
        ...intelligence.summary,
        testFilesCount: testFiles.length,
        commitsCount: commits.length,
        openPrCount: pullRequests.filter(
          (p) => p.state.toLowerCase() === 'open',
        ).length,
        workflowsCount: repoDetails?.workflows.length ?? 0,
      },
      qaSummary: {
        totalCases: qaCases.length,
        passedCases: qaCases.filter((c) => c.lastStatus === 'PASSED').length,
        failedCases: qaCases.filter((c) => c.lastStatus === 'FAILED').length,
        pendingCases: qaCases.filter((c) => c.lastStatus === 'PENDING').length,
        automatedCases: qaCases.filter(
          (c) => c.automationStatus === 'AUTOMATED',
        ).length,
        cases: qaCases,
        suites: qaSuites,
      },
      discoveredTests: discoveredVersions.map((v) => ({
        id: v.discoveredTestCase.id,
        versionId: v.id,
        externalKey: v.discoveredTestCase.externalKey,
        title: v.title,
        suitePath: v.suitePath,
        fullTitle: v.fullTitle,
        filePath: v.filePath,
        lineNumber: v.lineNumber,
        endLine: v.endLine,
        framework: v.framework,
        frameworkConfidence: v.discoveredTestCase.frameworkConfidence,
        testCategory: v.testCategory,
        modifier: v.modifier,
        isParameterized: v.discoveredTestCase.isParameterized,
        branch: v.branch,
        commitSha: v.commitSha,
        discoveredAt: v.discoveredAt,
        qaMappings: v.discoveredTestCase.qaMappings,
      })),
      files: intelligence.files,
      symbols: intelligence.symbols,
      testMappings: intelligence.testMappings,
      docSections: intelligence.docSections,
      branches: intelligence.branches,
      tags: intelligence.tags,
      issues: intelligence.issues,
      commits,
      pullRequests,
      workflowRuns,
      workflows: repoDetails?.workflows ?? [],
      remoteBranches: repoDetails?.branches ?? [],
      docFiles: repoDetails?.docFiles ?? [],
      testProfile,
      testFiles,
      dependencies: {
        edges,
        topHubs,
        externalPackages: (testProfile?.dependenciesJson as {
          dependencies?: Record<string, string>;
          devDependencies?: Record<string, string>;
        } | null) ?? { dependencies: {}, devDependencies: {} },
      },
      hubDocuments,
    };
  }

  async askCodebase(repositoryId: string, question: string) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: {
        id: true,
        fullName: true,
        projectId: true,
        description: true,
        language: true,
      },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const searchHits = await this.repoIntelligence.searchProjectContext({
      projectId: repo.projectId,
      query: question,
      repositoryIds: [repositoryId],
      limit: 8,
    });

    const hitPaths = Array.from(new Set(searchHits.map((h) => h.filePath)));
    const [depEdges, relatedSymbols] = await Promise.all([
      hitPaths.length > 0
        ? this.prisma.repoFileDependency.findMany({
            where: {
              repositoryId,
              isTestLink: false,
              OR: [
                { sourceFile: { path: { in: hitPaths } } },
                { targetFile: { path: { in: hitPaths } } },
              ],
            },
            take: 30,
            select: {
              sourceFile: { select: { path: true } },
              targetFile: { select: { path: true } },
            },
          })
        : Promise.resolve([]),
      hitPaths.length > 0
        ? this.prisma.repoCodeSymbol.findMany({
            where: { repositoryId, filePath: { in: hitPaths } },
            take: 40,
            select: {
              filePath: true,
              name: true,
              kind: true,
              routeMethod: true,
              routePath: true,
              startLine: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const traceEdges = depEdges
      .filter((e) => Boolean(e.targetFile))
      .map((e) => `${e.sourceFile.path} -> ${e.targetFile!.path}`);

    const uniqueTraceChain = Array.from(new Set(traceEdges)).slice(0, 14);
    const { apiKey, model } = this.getGroqConfig();

    if (apiKey && searchHits.length > 0) {
      try {
        const contextText = searchHits
          .map(
            (h, idx) =>
              `[${idx + 1}] ${h.filePath}:${h.startLine}-${h.endLine}${
                h.symbolName ? ` (${h.symbolName})` : ''
              }\nRelated docs: ${h.relatedDocs.join(', ') || 'none'}\nRelated tests: ${
                h.relatedTests.join(', ') || 'none'
              }\n${h.content.slice(0, 800)}`,
          )
          .join('\n\n');

        const prompt = `You are explaining the repository "${repo.fullName}" to an engineering team.
Question: ${question}

Dependency edges discovered in code:
${uniqueTraceChain.join('\n') || 'None directly matched'}

Endpoints / Models in matched files:
${
  relatedSymbols
    .filter((s) => s.kind === 'ROUTE' || s.kind === 'MODEL')
    .map(
      (s) =>
        `- ${s.routeMethod ? `${s.routeMethod} ${s.routePath}` : s.kind} ${s.name} (${s.filePath}:${s.startLine})`,
    )
    .join('\n') || 'None'
}

Code & Documentation snippets:
${contextText}

Provide a clear, accurate technical explanation citing exact file paths and line numbers from the snippets above. Trace the module/request flow cleanly (e.g. route -> controller -> service -> model) when relevant. Do not invent files not shown above.`;

        const res = await fetch(
          'https://api.groq.com/openai/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              temperature: 0.2,
              max_tokens: 900,
              messages: [{ role: 'user', content: prompt }],
            }),
          },
        );

        if (res.ok) {
          const json = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const answer = json.choices?.[0]?.message?.content?.trim();
          if (answer) {
            return {
              answer,
              traceChain: uniqueTraceChain,
              sources: searchHits,
              usedAi: true,
            };
          }
        }
      } catch (err) {
        this.logger.warn(
          `Groq askCodebase error: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      }
    }

    const fallbackSummary =
      searchHits.length === 0
        ? `No indexed matches found for "${question}" yet. Run repository indexing first so files, symbols, and search embeddings are populated.`
        : `Top relevant files for "${question}" in ${repo.fullName}:\n` +
          searchHits
            .slice(0, 5)
            .map(
              (h) =>
                `- ${h.filePath}:${h.startLine}-${h.endLine}${
                  h.symbolName ? ` (${h.symbolName})` : ''
                }`,
            )
            .join('\n') +
          (uniqueTraceChain.length > 0
            ? `\n\nDependency flow:\n${uniqueTraceChain
                .slice(0, 6)
                .map((e) => `- ${e}`)
                .join('\n')}`
            : '');

    return {
      answer: fallbackSummary,
      traceChain: uniqueTraceChain,
      sources: searchHits,
      usedAi: false,
    };
  }

  async analyzePullRequest(
    userId: string,
    repositoryId: string,
    prNumber: number,
  ) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: { id: true, owner: true, repo: true, fullName: true },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const pr = await this.prisma.gitHubPullRequest.findUnique({
      where: { repositoryId_prNumber: { repositoryId, prNumber } },
    });
    if (!pr) {
      throw new NotFoundException(
        `Pull request #${prNumber} not found in this repository.`,
      );
    }

    let changedFiles = pr.changedFiles ?? [];
    let description = pr.description ?? '';

    if (changedFiles.length === 0 || !description) {
      const baseUrl = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
      const [prRes, filesRes] = await Promise.all([
        this.githubService.fetchGitHubApi(
          userId,
          `${baseUrl}/pulls/${prNumber}`,
        ),
        this.githubService.fetchGitHubApi(
          userId,
          `${baseUrl}/pulls/${prNumber}/files?per_page=60`,
        ),
      ]);
      if (prRes.response.ok) {
        const json = (await prRes.response.json()) as { body?: string | null };
        description = json.body?.slice(0, 4000) ?? '';
      }
      if (filesRes.response.ok) {
        changedFiles = (
          (await filesRes.response.json()) as Array<{ filename: string }>
        ).map((f) => f.filename);
      }
    }

    const [symbols, depLinks, docSections] = await Promise.all([
      changedFiles.length > 0
        ? this.prisma.repoCodeSymbol.findMany({
            where: { repositoryId, filePath: { in: changedFiles } },
            select: {
              filePath: true,
              name: true,
              kind: true,
              routeMethod: true,
              routePath: true,
            },
          })
        : Promise.resolve([]),
      changedFiles.length > 0
        ? this.prisma.repoFileDependency.findMany({
            where: {
              repositoryId,
              OR: [
                { sourceFile: { path: { in: changedFiles } } },
                { targetFile: { path: { in: changedFiles } } },
              ],
            },
            select: {
              isTestLink: true,
              sourceFile: { select: { path: true } },
              targetFile: { select: { path: true } },
            },
          })
        : Promise.resolve([]),
      this.prisma.repoDocSection.findMany({
        where: { repositoryId },
        select: { filePath: true, heading: true, linkedPaths: true },
      }),
    ]);

    const affectedModulesSet = new Set<string>();
    for (const file of changedFiles) {
      const segments = file.split('/');
      if (segments.length >= 3 && segments[0] === 'src') {
        affectedModulesSet.add(segments.slice(0, 3).join('/'));
      } else if (segments.length >= 2) {
        affectedModulesSet.add(segments.slice(0, 2).join('/'));
      } else {
        affectedModulesSet.add(file);
      }
    }
    for (const sym of symbols) {
      if (sym.kind === 'ROUTE' && sym.routePath) {
        affectedModulesSet.add(`${sym.routeMethod ?? 'API'} ${sym.routePath}`);
      }
    }

    const existingTests = Array.from(
      new Set(
        depLinks
          .filter((d) => d.isTestLink)
          .map((d) => d.sourceFile.path)
          .concat(changedFiles.filter((f) => /\.(spec|test)\./i.test(f))),
      ),
    ).slice(0, 20);

    const changedSet = new Set(changedFiles);
    const relatedDocs = Array.from(
      new Set(
        docSections
          .filter((sec) => sec.linkedPaths.some((p) => changedSet.has(p)))
          .map((sec) => sec.filePath)
          .concat(changedFiles.filter((f) => isMarkdownPath(f))),
      ),
    ).slice(0, 12);

    const highRiskPattern =
      /(auth|security|permission|rbac|prisma\/schema|migration|payment|webhook|secret|token|billing)/i;
    const isHighRisk =
      changedFiles.length > 12 ||
      changedFiles.some((f) => highRiskPattern.test(f));
    const isMediumRisk =
      !isHighRisk &&
      (changedFiles.length >= 4 ||
        symbols.some((s) => s.kind === 'ROUTE' || s.kind === 'MODEL'));

    let riskLevel: PrRiskLevel = isHighRisk
      ? 'HIGH'
      : isMediumRisk
        ? 'MEDIUM'
        : 'LOW';

    const recommendedTests = new Set<string>();
    if (
      existingTests.length === 0 &&
      changedFiles.some((f) => /\.(ts|tsx|js|jsx|py|go)$/i.test(f))
    ) {
      recommendedTests.add(
        'Add unit tests covering the modified functions/services',
      );
    } else if (existingTests.length > 0) {
      recommendedTests.add(
        `Run existing mapped tests (${existingTests.slice(0, 3).join(', ')})`,
      );
    }
    if (symbols.some((s) => s.kind === 'ROUTE')) {
      recommendedTests.add(
        'API integration & RBAC permission checks for modified endpoints',
      );
    }
    if (changedFiles.some((f) => highRiskPattern.test(f))) {
      recommendedTests.add(
        'Authentication, authorization, and security regression tests',
      );
    }
    if (changedFiles.some((f) => /\.(tsx|jsx|css)$/i.test(f))) {
      recommendedTests.add(
        'UI component & end-to-end Playwright flow verification',
      );
    }
    if (relatedDocs.length > 0) {
      recommendedTests.add(
        `Review documentation updates (${relatedDocs.slice(0, 2).join(', ')})`,
      );
    }

    let analysisSummary =
      `PR #${prNumber} modifies ${changedFiles.length} file(s) across ${affectedModulesSet.size} module area(s). ` +
      (existingTests.length > 0
        ? `Found ${existingTests.length} existing linked test file(s).`
        : 'No directly linked test files detected for these files.');

    const { apiKey, model } = this.getGroqConfig();
    if (apiKey && changedFiles.length > 0) {
      try {
        const aiRes = await fetch(
          'https://api.groq.com/openai/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              temperature: 0.15,
              response_format: { type: 'json_object' },
              messages: [
                {
                  role: 'user',
                  content: `Analyze PR #${prNumber} in "${repo.fullName}".
Title: ${pr.title}
Description: ${description.slice(0, 1200) || 'None'}
Changed files: ${changedFiles.slice(0, 30).join(', ')}
Affected symbols/routes: ${
                    symbols
                      .slice(0, 20)
                      .map((s) =>
                        s.routePath
                          ? `${s.routeMethod} ${s.routePath}`
                          : `${s.kind} ${s.name}`,
                      )
                      .join(', ') || 'None'
                  }
Existing tests: ${existingTests.join(', ') || 'None'}
Related docs: ${relatedDocs.join(', ') || 'None'}

Return JSON:
{
  "riskLevel": "LOW" | "MEDIUM" | "HIGH",
  "summary": "2-3 concise sentences explaining the change, impact, and key risks",
  "recommendedTests": ["3 to 5 concise recommended test suites or verification checks"]
}`,
                },
              ],
            }),
          },
        );
        if (aiRes.ok) {
          const json = (await aiRes.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const rawContent = json.choices?.[0]?.message?.content;
          if (rawContent) {
            const parsed = JSON.parse(rawContent) as {
              riskLevel?: string;
              summary?: string;
              recommendedTests?: string[];
            };
            if (
              parsed.riskLevel === 'LOW' ||
              parsed.riskLevel === 'MEDIUM' ||
              parsed.riskLevel === 'HIGH'
            ) {
              riskLevel = parsed.riskLevel;
            }
            if (parsed.summary?.trim()) {
              analysisSummary = parsed.summary.trim();
            }
            if (
              Array.isArray(parsed.recommendedTests) &&
              parsed.recommendedTests.length > 0
            ) {
              recommendedTests.clear();
              for (const rec of parsed.recommendedTests.slice(0, 6)) {
                if (typeof rec === 'string' && rec.trim()) {
                  recommendedTests.add(rec.trim());
                }
              }
            }
          }
        }
      } catch {
        // fallback deterministic analysis stays intact
      }
    }

    const updated = await this.prisma.gitHubPullRequest.update({
      where: { id: pr.id },
      data: {
        description: description || pr.description,
        changedFiles,
        changedFilesCount: changedFiles.length,
        riskLevel,
        analysisSummary,
        affectedModules: Array.from(affectedModulesSet).slice(0, 15),
        relatedDocs,
        existingTests,
        recommendedTests: Array.from(recommendedTests),
        analyzedAt: new Date(),
      },
    });

    return updated;
  }

  async getDocFileForEditing(
    userId: string,
    repositoryId: string,
    filePath: string,
  ) {
    if (!isMarkdownPath(filePath)) {
      throw new BadRequestException(
        'Only Markdown documentation files (.md, .mdx) can be edited. Source code modification is disabled.',
      );
    }

    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: {
        id: true,
        owner: true,
        repo: true,
        defaultBranch: true,
        docSyncMode: true,
      },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const cleanPath = filePath.replace(/^\/+/, '');
    const res = await this.githubService.fetchGitHubApi(
      userId,
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/contents/${encodeGitHubPath(
        cleanPath,
      )}?ref=${encodeURIComponent(repo.defaultBranch)}`,
    );

    let githubContent = '';
    let githubSha: string | null = null;
    if (res.response.ok) {
      const json = (await res.response.json()) as {
        content?: string;
        encoding?: string;
        sha?: string;
      };
      githubSha = json.sha ?? null;
      if (json.content && json.encoding === 'base64') {
        githubContent = Buffer.from(
          json.content.replace(/\n/g, ''),
          'base64',
        ).toString('utf8');
      }
    }

    const existingDoc = await this.prisma.document.findFirst({
      where: { repositoryId, filePath: cleanPath },
      orderBy: { updatedAt: 'desc' },
    });

    return {
      filePath: cleanPath,
      branch: repo.defaultBranch,
      docSyncMode: repo.docSyncMode,
      githubSha,
      githubContent,
      hubDocument: existingDoc,
    };
  }

  async proposeDocPr(
    userId: string,
    user: RequestUser,
    repositoryId: string,
    dto: ProposeDocPrDto,
  ) {
    const cleanPath = dto.filePath.replace(/^\/+/, '');
    if (!isMarkdownPath(cleanPath)) {
      throw new BadRequestException(
        'Only Markdown documentation files (.md, .mdx) can be modified. Source code modification is disabled.',
      );
    }

    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: {
        id: true,
        owner: true,
        repo: true,
        fullName: true,
        defaultBranch: true,
        projectId: true,
      },
    });
    if (!repo) {
      throw new NotFoundException('Connected repository not found.');
    }

    const baseTitle = dto.title?.trim() || `${repo.repo} — ${cleanPath}`;
    const slugBase = `${repo.repo}-${cleanPath}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 64);

    // Always propose documentation edits through a dedicated docs branch & GitHub PR
    const baseApi = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
    const [refRes, fileRes] = await Promise.all([
      this.githubService.fetchGitHubApi(
        userId,
        `${baseApi}/git/ref/heads/${encodeURIComponent(repo.defaultBranch)}`,
      ),
      this.githubService.fetchGitHubApi(
        userId,
        `${baseApi}/contents/${encodeGitHubPath(cleanPath)}?ref=${encodeURIComponent(
          repo.defaultBranch,
        )}`,
      ),
    ]);

    if (!refRes.response.ok) {
      throw new BadRequestException(
        `Unable to resolve base branch "${repo.defaultBranch}" on GitHub.`,
      );
    }
    const refJson = (await refRes.response.json()) as {
      object?: { sha?: string };
    };
    const baseHeadSha = refJson.object?.sha;
    if (!baseHeadSha) {
      throw new BadRequestException(
        'Failed to resolve base branch commit SHA.',
      );
    }

    let existingFileSha: string | undefined;
    let importedContent = '';
    if (fileRes.response.ok) {
      const fileJson = (await fileRes.response.json()) as {
        sha?: string;
        content?: string;
        encoding?: string;
      };
      existingFileSha = fileJson.sha;
      if (fileJson.content && fileJson.encoding === 'base64') {
        importedContent = Buffer.from(
          fileJson.content.replace(/\n/g, ''),
          'base64',
        ).toString('utf8');
      }
    }

    const prBranch = `docs/${slugBase.slice(0, 36)}-${Date.now().toString(36).slice(-4)}`;
    const createBranchRes = await this.githubService.fetchGitHubApi(
      userId,
      `${baseApi}/git/refs`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ref: `refs/heads/${prBranch}`,
          sha: baseHeadSha,
        }),
      },
    );
    if (!createBranchRes.response.ok) {
      const errText = await createBranchRes.response.text().catch(() => '');
      throw new BadRequestException(
        `Could not create documentation branch on GitHub: ${errText.slice(0, 180) || createBranchRes.response.status}`,
      );
    }

    const commitMessage =
      dto.summary?.trim() || `docs: update ${cleanPath} from EngOps Hub`;
    const putFileRes = await this.githubService.fetchGitHubApi(
      userId,
      `${baseApi}/contents/${encodeGitHubPath(cleanPath)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: commitMessage,
          content: Buffer.from(dto.content, 'utf8').toString('base64'),
          branch: prBranch,
          ...(existingFileSha ? { sha: existingFileSha } : {}),
        }),
      },
    );
    if (!putFileRes.response.ok) {
      const errText = await putFileRes.response.text().catch(() => '');
      throw new BadRequestException(
        `Failed to commit documentation update: ${errText.slice(0, 180) || putFileRes.response.status}`,
      );
    }

    const prTitle = dto.title?.trim() || `docs: update ${cleanPath}`;
    const prBody = [
      dto.summary?.trim() ||
        `Documentation update proposed from EngOps Hub for \`${cleanPath}\`.`,
      '',
      `Proposed by: ${user.name || user.email}`,
      '_Note: Only Markdown documentation files can be edited via EngOps Hub._',
    ].join('\n');

    const createPrRes = await this.githubService.fetchGitHubApi(
      userId,
      `${baseApi}/pulls`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: prTitle,
          head: prBranch,
          base: repo.defaultBranch,
          body: prBody,
        }),
      },
    );
    if (!createPrRes.response.ok) {
      const errText = await createPrRes.response.text().catch(() => '');
      throw new BadRequestException(
        `Branch committed, but Pull Request creation failed: ${errText.slice(0, 180) || createPrRes.response.status}`,
      );
    }

    const createdPr = (await createPrRes.response.json()) as {
      number: number;
      html_url: string;
    };

    const existingDoc = dto.documentId
      ? await this.prisma.document.findUnique({ where: { id: dto.documentId } })
      : await this.prisma.document.findFirst({
          where: { repositoryId, filePath: cleanPath },
        });

    const syncedHash = sha256(importedContent || dto.content);
    const savedDoc = existingDoc
      ? await this.prisma.document.update({
          where: { id: existingDoc.id },
          data: {
            title: baseTitle,
            content: dto.content,
            importedContent: importedContent || existingDoc.importedContent,
            sourceCommitSha: baseHeadSha,
            lastSyncedHash: syncedHash,
            branch: repo.defaultBranch,
            syncStatus: 'PR_OPEN',
            prNumber: createdPr.number,
            prUrl: createdPr.html_url,
            prBranch,
            prUpdatedAt: new Date(),
            version: existingDoc.version + 1,
            revisions: {
              create: {
                version: existingDoc.version + 1,
                content: dto.content,
                summary: `Proposed GitHub PR #${createdPr.number} (${prBranch})`,
                editedById: userId,
              },
            },
          },
        })
      : await this.prisma.document.create({
          data: {
            title: baseTitle,
            slug: `${slugBase}-${Date.now().toString(36).slice(-4)}`,
            category: 'INTEGRATION_DOCUMENTATION',
            content: dto.content,
            importedContent: importedContent || dto.content,
            sourceCommitSha: baseHeadSha,
            lastSyncedHash: syncedHash,
            projectId: repo.projectId,
            repositoryId: repo.id,
            filePath: cleanPath,
            branch: repo.defaultBranch,
            syncStatus: 'PR_OPEN',
            prNumber: createdPr.number,
            prUrl: createdPr.html_url,
            prBranch,
            prUpdatedAt: new Date(),
            authorId: userId,
            revisions: {
              create: {
                version: 1,
                content: dto.content,
                summary: `Proposed GitHub PR #${createdPr.number} (${prBranch})`,
                editedById: userId,
              },
            },
          },
        });

    return {
      mode: 'PR_BASED' as const,
      documentId: savedDoc.id,
      syncStatus: savedDoc.syncStatus,
      prNumber: createdPr.number,
      prUrl: createdPr.html_url,
      prBranch,
    };
  }
}
