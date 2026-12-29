import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Prisma, QaExecutionStatus, QaTestType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AzureDevopsService } from '../azure-devops/azure-devops.service.js';
import { GithubService } from '../github/github.service.js';
import { RepoIntelligenceService } from '../github/repo-intelligence.service.js';
import {
  extractSafeReportFilesFromZip,
  parseCiReportContent,
  sanitizeCiLogExcerpt,
  type ParsedCiTestResult,
} from './qa-report.parser.js';
import type {
  AiGenerateQaPlanDto,
  CreateIssueFromResultDto,
  QaSignOffDto,
  TriggerCiTestRunDto,
  UpdateTestProfileDto,
} from './dto/qa.dto.js';

export interface AiTestGapSuggestion {
  title: string;
  rationale: string;
  testCategory: 'UNIT' | 'INTEGRATION' | 'API' | 'E2E' | 'SECURITY';
  framework: string;
  targetFilePath: string;
  codeSnippet: string;
}

@Injectable()
export class QaService {
  private readonly logger = new Logger(QaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly githubService: GithubService,
    private readonly repoIntelligence: RepoIntelligenceService,
    private readonly azureDevopsService: AzureDevopsService,
  ) {}

  private getGroqConfig() {
    const apiKey =
      this.configService.get<string>('integrations.groqApiKey')?.trim() || '';
    const model =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';
    return { apiKey, model };
  }

  async getWorkspace(filters?: { projectId?: string }) {
    const whereProject = filters?.projectId
      ? { projectId: filters.projectId }
      : {};

    const [
      projects,
      workItems,
      testProfiles,
      runs,
      recentWorkflowRuns,
      releases,
      discoveredTestVersions,
    ] = await Promise.all([
      this.prisma.project.findMany({
        orderBy: { name: 'asc' },
        select: {
          id: true,
          code: true,
          name: true,
          repositories: {
            select: {
              id: true,
              fullName: true,
              defaultBranch: true,
              language: true,
              projectId: true,
              branches: {
                select: { name: true, isDefault: true },
                orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
                take: 25,
              },
              testProfile: {
                select: {
                  frameworks: true,
                  ciWorkflows: true,
                  packageManager: true,
                },
              },
            },
          },
          azureConnection: { select: { id: true, azureProject: true } },
        },
      }),
      this.prisma.azureWorkItem.findMany({
        where: whereProject,
        orderBy: { updatedAt: 'desc' },
        take: 120,
        select: {
          id: true,
          externalId: true,
          title: true,
          workItemType: true,
          state: true,
          projectId: true,
        },
      }),
      this.prisma.repoTestProfile.findMany({
        where: whereProject,
        include: {
          repository: {
            select: { id: true, fullName: true, defaultBranch: true, language: true },
          },
          project: { select: { id: true, code: true, name: true } },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.qaTestRun.findMany({
        where: whereProject,
        include: {
          project: { select: { id: true, code: true, name: true } },
          repository: { select: { id: true, fullName: true } },
          release: { select: { id: true, name: true, version: true } },
          triggeredBy: { select: { id: true, name: true } },
          results: {
            orderBy: [{ status: 'asc' }, { executedAt: 'desc' }],
            take: 200,
          },
        },
        orderBy: { startedAt: 'desc' },
        take: 40,
      }),
      this.prisma.gitHubWorkflowRun.findMany({
        where: filters?.projectId
          ? { repository: { projectId: filters.projectId } }
          : {},
        include: {
          repository: {
            select: {
              id: true,
              fullName: true,
              projectId: true,
              project: { select: { id: true, code: true, name: true } },
            },
          },
        },
        orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
        take: 30,
      }),
      this.prisma.projectRelease.findMany({
        where: whereProject,
        select: {
          id: true,
          name: true,
          version: true,
          environment: true,
          status: true,
          qaSignOffStatus: true,
          qaSummary: true,
          projectId: true,
          project: { select: { id: true, code: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.discoveredTestCaseVersion.findMany({
        where: {
          isLatestOnBranch: true,
          isDeletedInBranch: false,
          ...(filters?.projectId
            ? { discoveredTestCase: { projectId: filters.projectId } }
            : {}),
        },
        include: {
          discoveredTestCase: {
            select: {
              id: true,
              externalKey: true,
              projectId: true,
              repositoryId: true,
              frameworkConfidence: true,
              isParameterized: true,
              repository: {
                select: { id: true, fullName: true, defaultBranch: true },
              },
              testResults: {
                orderBy: { executedAt: 'desc' },
                take: 1,
                select: {
                  status: true,
                  durationMs: true,
                  executedAt: true,
                },
              },
            },
          },
        },
        orderBy: [{ filePath: 'asc' }, { lineNumber: 'asc' }],
        take: 500,
      }),
    ]);

    const discoveredTests = discoveredTestVersions.map((v) => ({
      id: v.discoveredTestCase.id,
      versionId: v.id,
      externalKey: v.discoveredTestCase.externalKey,
      projectId: v.discoveredTestCase.projectId,
      repositoryId: v.discoveredTestCase.repositoryId,
      repository: v.discoveredTestCase.repository,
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
      latestResult: v.discoveredTestCase.testResults[0] ?? null,
    }));

    const totalCiRuns = runs.length;
    const failingRuns = runs.filter((r) => r.status === 'FAILED').length;
    const passedCiResults = runs.reduce((acc, r) => acc + r.passedCount, 0);
    const failedCiResults = runs.reduce((acc, r) => acc + r.failedCount, 0);
    const executedCiResults = passedCiResults + failedCiResults;
    const ciPassRate =
      executedCiResults > 0
        ? Math.round((passedCiResults / executedCiResults) * 100)
        : totalCiRuns > 0
          ? Math.round(
              (runs.filter((r) => r.status === 'PASSED').length / totalCiRuns) *
                100,
            )
          : 0;

    return {
      projects,
      workItems,
      testProfiles,
      runs,
      recentWorkflowRuns,
      releases,
      discoveredTests,
      metrics: {
        totalDiscoveredTests: discoveredTests.length,
        discoveredSkippedCount: discoveredTests.filter(
          (t) => t.modifier === 'SKIPPED' || t.modifier === 'DISABLED',
        ).length,
        discoveredFocusedCount: discoveredTests.filter(
          (t) => t.modifier === 'FOCUSED',
        ).length,
        totalCiRuns,
        failingRuns,
        passedCiResults,
        failedCiResults,
        executedCiResults,
        ciPassRate,
        verifiedProfiles: testProfiles.filter((p) => p.isVerified).length,
      },
    };
  }

  async updateTestProfile(repositoryId: string, dto: UpdateTestProfileDto) {
    const existing = await this.prisma.repoTestProfile.findUnique({
      where: { repositoryId },
    });
    if (!existing) {
      throw new NotFoundException(
        'Test profile not found for this repository. Sync the repository first.',
      );
    }

    return this.prisma.repoTestProfile.update({
      where: { repositoryId },
      data: {
        ...(dto.languages !== undefined ? { languages: dto.languages } : {}),
        ...(dto.frameworks !== undefined ? { frameworks: dto.frameworks } : {}),
        ...(dto.packageManager !== undefined
          ? { packageManager: dto.packageManager }
          : {}),
        ...(dto.runtimeVersions !== undefined
          ? { runtimeVersions: dto.runtimeVersions }
          : {}),
        ...(dto.testCommands !== undefined ? { testCommands: dto.testCommands } : {}),
        ...(dto.testDirectories !== undefined
          ? { testDirectories: dto.testDirectories }
          : {}),
        ...(dto.configFiles !== undefined ? { configFiles: dto.configFiles } : {}),
        ...(dto.ciWorkflows !== undefined ? { ciWorkflows: dto.ciWorkflows } : {}),
        ...(dto.envExampleVars !== undefined
          ? { envExampleVars: dto.envExampleVars }
          : {}),
        ...(dto.requiredServices !== undefined
          ? { requiredServices: dto.requiredServices }
          : {}),
        ...(dto.setupInstructions !== undefined
          ? { setupInstructions: dto.setupInstructions }
          : {}),
        ...(dto.cleanupInstructions !== undefined
          ? { cleanupInstructions: dto.cleanupInstructions }
          : {}),
        ...(dto.testEnvironments !== undefined
          ? { testEnvironments: dto.testEnvironments }
          : {}),
        ...(dto.reportFormats !== undefined ? { reportFormats: dto.reportFormats } : {}),
        ...(dto.knownLimitations !== undefined
          ? { knownLimitations: dto.knownLimitations }
          : {}),
        ...(dto.isVerified !== undefined ? { isVerified: dto.isVerified } : {}),
      },
      include: {
        repository: {
          select: { id: true, fullName: true, defaultBranch: true, language: true },
        },
        project: { select: { id: true, code: true, name: true } },
      },
    });
  }

  async generateAiTestPlan(dto: AiGenerateQaPlanDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      select: { id: true, code: true, name: true, description: true, techStack: true },
    });
    if (!project) throw new NotFoundException('Project not found.');

    const [workItem, pr, testFiles, testProfile, discoveredCount] = await Promise.all([
      dto.azureWorkItemId
        ? this.prisma.azureWorkItem.findUnique({
            where: { id: dto.azureWorkItemId },
            select: { id: true, externalId: true, title: true, workItemType: true, state: true },
          })
        : Promise.resolve(null),
      dto.repositoryId && dto.pullRequestNumber
        ? this.prisma.gitHubPullRequest.findUnique({
            where: {
              repositoryId_prNumber: {
                repositoryId: dto.repositoryId,
                prNumber: dto.pullRequestNumber,
              },
            },
          })
        : Promise.resolve(null),
      this.prisma.repoIndexedFile.findMany({
        where: {
          projectId: dto.projectId,
          ...(dto.repositoryId ? { repositoryId: dto.repositoryId } : {}),
          fileType: 'TEST',
          isDeleted: false,
        },
        take: 25,
        select: { path: true },
      }),
      dto.repositoryId
        ? this.prisma.repoTestProfile.findUnique({
            where: { repositoryId: dto.repositoryId },
            select: { frameworks: true, languages: true, packageManager: true },
          })
        : Promise.resolve(null),
      this.prisma.discoveredTestCase.count({
        where: {
          projectId: dto.projectId,
          ...(dto.repositoryId ? { repositoryId: dto.repositoryId } : {}),
        },
      }),
    ]);

    const searchQuery = [
      dto.prompt,
      workItem?.title,
      pr?.title,
      pr?.changedFiles?.slice(0, 6).join(' '),
    ]
      .filter(Boolean)
      .join(' ')
      .trim();

    const semanticHits = searchQuery
      ? await this.repoIntelligence
          .searchProjectContext({
            projectId: dto.projectId,
            query: searchQuery,
            repositoryIds: dto.repositoryId ? [dto.repositoryId] : undefined,
            limit: 6,
          })
          .catch(() => [])
      : [];

    const detectedFramework = testProfile?.frameworks[0] ?? 'Vitest';
    const suggestions: AiTestGapSuggestion[] = [];

    const { apiKey, model } = this.getGroqConfig();
    if (apiKey) {
      try {
        const prompt = `Analyze automated test gaps and generate 3 to 5 framework-native automated test specs/snippets for project "${project.name}".
Context:
- Primary Framework: ${detectedFramework} (${testProfile?.languages.join(', ') || project.techStack || 'TypeScript'})
- Existing discovered tests count: ${discoveredCount}
- Work Item: ${workItem ? `#${workItem.externalId} (${workItem.workItemType}) ${workItem.title}` : 'None'}
- Pull Request: ${pr ? `#${pr.prNumber} ${pr.title} | Files: ${pr.changedFiles.slice(0, 12).join(', ')}` : 'None'}
- Existing test files: ${testFiles.map((f) => f.path).join(', ') || 'None indexed'}
- Code/Doc context: ${semanticHits.map((h) => `${h.filePath}:${h.startLine} (${h.symbolName ?? h.chunkType})`).join(', ') || 'None'}
- Focus instructions: ${dto.prompt || 'Cover happy paths, validation boundaries, permissions, and regression edge cases.'}
- Target categories: ${(dto.targetTypes ?? ['UNIT', 'API', 'INTEGRATION', 'E2E']).join(', ')}

Return strict JSON:
{
  "suggestions": [
    {
      "title": "Short test goal",
      "rationale": "Why this gap matters based on code/ticket context",
      "testCategory": "UNIT" | "INTEGRATION" | "API" | "E2E" | "SECURITY",
      "framework": "${detectedFramework}",
      "targetFilePath": "suggested path e.g. src/modules/auth/auth.spec.ts",
      "codeSnippet": "Ready-to-paste test block using describe/it/expect or playwright syntax"
    }
  ]
}`;

        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.2,
            response_format: { type: 'json_object' },
            messages: [{ role: 'user', content: prompt }],
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const raw = json.choices?.[0]?.message?.content;
          if (raw) {
            const parsed = JSON.parse(raw) as { suggestions?: AiTestGapSuggestion[] };
            if (Array.isArray(parsed.suggestions)) {
              for (const item of parsed.suggestions.slice(0, 6)) {
                if (item?.title && item?.codeSnippet) {
                  suggestions.push({
                    title: item.title,
                    rationale: item.rationale || 'Covers identified edge case.',
                    testCategory: item.testCategory || 'UNIT',
                    framework: item.framework || detectedFramework,
                    targetFilePath: item.targetFilePath || testFiles[0]?.path || 'tests/generated.spec.ts',
                    codeSnippet: item.codeSnippet,
                  });
                }
              }
            }
          }
        }
      } catch (err) {
        this.logger.warn(
          `Groq AI test gap analyzer fallback: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      }
    }

    if (suggestions.length === 0) {
      const subject = workItem?.title || pr?.title || dto.prompt || project.name;
      const fallbackPath = testFiles[0]?.path ?? 'tests/automated-regression.spec.ts';
      suggestions.push(
        {
          title: `Validate happy-path behavior for ${subject}`,
          rationale: 'Ensures core business flow persists and returns expected HTTP status.',
          testCategory: 'INTEGRATION',
          framework: detectedFramework,
          targetFilePath: fallbackPath,
          codeSnippet: `describe('${subject}', () => {\n  it('completes primary workflow cleanly', async () => {\n    // Arrange valid payload & authenticated user\n    // Act against endpoint/service\n    expect(true).toBe(true);\n  });\n});`,
        },
        {
          title: `Enforce validation & RBAC permission guards for ${subject}`,
          rationale: 'Verifies malformed requests (400) and unauthorized roles (403) are blocked.',
          testCategory: 'SECURITY',
          framework: detectedFramework,
          targetFilePath: fallbackPath,
          codeSnippet: `describe('${subject} guards', () => {\n  it('rejects invalid input and unauthorized callers', async () => {\n    // Assert 400 on malformed body & 403 on insufficient permissions\n    expect(true).toBe(true);\n  });\n});`,
        },
      );
    }

    return {
      framework: detectedFramework,
      discoveredCount,
      contextFiles: semanticHits.map((h) => h.filePath),
      suggestions,
    };
  }

  private async analyzeFailure(
    repositoryId: string | null | undefined,
    errorMessage: string | null | undefined,
    stackTrace: string | null | undefined,
  ): Promise<{ analysis: string; suspectedFiles: string[] }> {
    const raw = `${errorMessage ?? ''}\n${stackTrace ?? ''}`;
    const fileMatches = Array.from(
      new Set(
        (raw.match(/[a-zA-Z0-9_./-]+\.(?:ts|tsx|js|jsx|py|go)/g) ?? []).slice(
          0,
          6,
        ),
      ),
    );

    const recentCommits = repositoryId
      ? await this.prisma.repoCommit.findMany({
          where: { repositoryId },
          orderBy: { committedAt: 'desc' },
          take: 5,
          select: { sha: true, message: true },
        })
      : [];

    const { apiKey, model } = this.getGroqConfig();
    if (apiKey && raw.trim()) {
      try {
        const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.1,
            max_tokens: 300,
            messages: [
              {
                role: 'user',
                content: `Summarize the likely root cause of this test failure in 2-3 concise sentences.
Error/Trace:
${raw.slice(0, 2000)}

Recent commits:
${recentCommits.map((c) => `${c.sha.slice(0, 7)}: ${c.message.split('\n')[0]}`).join('\n') || 'None'}`,
              },
            ],
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const analysis = json.choices?.[0]?.message?.content?.trim();
          if (analysis) return { analysis, suspectedFiles: fileMatches };
        }
      } catch {
        // deterministic fallback below
      }
    }

    return {
      analysis: errorMessage
        ? `Failure detected: ${errorMessage}. ${
            fileMatches.length > 0
              ? `Check referenced files: ${fileMatches.join(', ')}.`
              : 'Review stack trace and recent repository commits.'
          }`
        : 'Test failed during CI execution; inspect logs for root cause.',
      suspectedFiles: fileMatches,
    };
  }

  async triggerCiTestRun(userId: string, dto: TriggerCiTestRunDto) {
    const dispatchRes = await this.githubService.dispatchWorkflow(
      userId,
      dto.repositoryId,
      String(dto.workflowId),
      { ref: dto.ref, inputs: dto.inputs },
    );

    return this.prisma.qaTestRun.create({
      data: {
        projectId: dto.projectId,
        repositoryId: dto.repositoryId,
        releaseId: dto.releaseId ?? null,
        name:
          dto.name?.trim() ||
          `CI Test Run · ${dispatchRes.fullName} (${dto.ref})`,
        scopeType: dto.scopeType,
        scopeRef: dto.scopeRef ?? null,
        status: 'RUNNING',
        branch: dto.ref,
        environment: dto.environment ?? 'GitHub Actions CI',
        workflowId: String(dto.workflowId),
        triggeredById: userId,
        logsSummary: `Dispatched GitHub Actions workflow ${dto.workflowId} on branch ${dto.ref}.`,
      },
    });
  }

  async syncCiTestRun(userId: string, runId: string) {
    const run = await this.prisma.qaTestRun.findUnique({
      where: { id: runId },
      include: {
        repository: { select: { id: true, fullName: true } },
      },
    });
    if (!run || !run.repositoryId) {
      throw new NotFoundException('CI QA run or repository not found.');
    }

    await this.githubService.resync(userId, run.repositoryId);

    const targetGhRun = run.githubRunId
      ? await this.prisma.gitHubWorkflowRun.findFirst({
          where: { repositoryId: run.repositoryId, githubRunId: run.githubRunId },
        })
      : await this.prisma.gitHubWorkflowRun.findFirst({
          where: {
            repositoryId: run.repositoryId,
            ...(run.branch ? { branch: run.branch } : {}),
          },
          orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
        });

    if (!targetGhRun) {
      return run;
    }

    return this.ingestGithubWorkflowRun(
      userId,
      run.repositoryId,
      targetGhRun.githubRunId,
      run.id,
    );
  }

  async syncRepoCiRuns(userId: string, repositoryId: string) {
    await this.githubService.resync(userId, repositoryId);
    const ghRuns = await this.prisma.gitHubWorkflowRun.findMany({
      where: { repositoryId },
      orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
      take: 4,
    });

    const ingestedRuns = [];
    for (const ghRun of ghRuns) {
      const res = await this.ingestGithubWorkflowRun(
        userId,
        repositoryId,
        ghRun.githubRunId,
      );
      if (res) ingestedRuns.push(res);
    }

    return { syncedCount: ingestedRuns.length, runs: ingestedRuns };
  }

  async detectRepositoryTests(userId: string, repositoryId: string) {
    return this.repoIntelligence.detectRepositoryTests(userId, repositoryId);
  }

  async getGithubWorkflowRunResults(
    userId: string,
    repositoryId: string,
    githubRunId: string,
  ) {
    const existing = await this.prisma.qaTestRun.findFirst({
      where: { repositoryId, githubRunId: String(githubRunId) },
      include: {
        project: { select: { id: true, code: true, name: true } },
        repository: { select: { id: true, fullName: true } },
        results: {
          orderBy: [{ status: 'asc' }, { executedAt: 'desc' }],
        },
      },
    });
    if (existing) {
      return { run: existing, ingested: true };
    }

    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: { id: true, owner: true, repo: true, fullName: true, projectId: true },
    });
    if (!repo) throw new NotFoundException('Repository not found.');

    const base = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
    const [jobsRes, ghRun] = await Promise.all([
      this.githubService
        .fetchGitHubApi(userId, `${base}/actions/runs/${encodeURIComponent(githubRunId)}/jobs?per_page=50`)
        .catch(() => null),
      this.prisma.gitHubWorkflowRun.findFirst({
        where: { repositoryId, githubRunId: String(githubRunId) },
      }),
    ]);

    const jobsJson =
      jobsRes && jobsRes.response.ok
        ? (
            (await jobsRes.response.json()) as {
              jobs?: Array<{
                id: number;
                name: string;
                status: string;
                conclusion: string | null;
                started_at: string | null;
                completed_at: string | null;
                html_url: string;
                steps?: Array<{
                  number: number;
                  name: string;
                  status: string;
                  conclusion: string | null;
                }>;
              }>;
            }
          ).jobs?.map((j) => ({
            id: j.id,
            name: j.name,
            status: j.status,
            conclusion: j.conclusion,
            startedAt: j.started_at,
            completedAt: j.completed_at,
            htmlUrl: j.html_url,
            steps: (j.steps ?? []).map((s) => ({
              number: s.number,
              name: s.name,
              status: s.status,
              conclusion: s.conclusion,
            })),
          })) ?? []
        : [];

    return {
      ingested: false,
      run: {
        id: `preview-${githubRunId}`,
        name: ghRun?.name ?? `Workflow Run #${githubRunId}`,
        status:
          ghRun?.status === 'completed'
            ? ghRun.conclusion === 'success'
              ? 'PASSED'
              : 'FAILED'
            : 'RUNNING',
        executionStatus: ghRun?.status ?? 'unknown',
        resultStatus: null,
        reportProcessingStatus: 'NOT_INGESTED',
        branch: ghRun?.branch ?? null,
        commitSha: ghRun?.commitSha ?? null,
        githubRunId,
        githubRunUrl: ghRun?.htmlUrl ?? null,
        totalCount: 0,
        passedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        blockedCount: 0,
        durationMs: null,
        logsSummary: null,
        jobsJson,
        artifactsJson: [],
        results: [],
      },
    };
  }

  async ingestGithubWorkflowRun(
    userId: string,
    repositoryId: string,
    githubRunId: string,
    existingQaRunId?: string,
  ) {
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

    const base = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;
    const [runAttempt, jobsAttempt, artifactsAttempt] = await Promise.all([
      this.githubService
        .fetchGitHubApi(userId, `${base}/actions/runs/${encodeURIComponent(githubRunId)}`)
        .catch(() => null),
      this.githubService
        .fetchGitHubApi(userId, `${base}/actions/runs/${encodeURIComponent(githubRunId)}/jobs?per_page=50`)
        .catch(() => null),
      this.githubService
        .fetchGitHubApi(userId, `${base}/actions/runs/${encodeURIComponent(githubRunId)}/artifacts?per_page=20`)
        .catch(() => null),
    ]);

    const dbGhRun = await this.prisma.gitHubWorkflowRun.findFirst({
      where: { repositoryId, githubRunId: String(githubRunId) },
    });

    const ghRunApi =
      runAttempt && runAttempt.response.ok
        ? ((await runAttempt.response.json()) as {
            id?: number;
            name?: string;
            head_branch?: string;
            head_sha?: string;
            status?: string;
            conclusion?: string | null;
            html_url?: string;
            run_number?: number;
            created_at?: string;
          })
        : null;

    const executionStatus = ghRunApi?.status ?? dbGhRun?.status ?? 'completed';
    const conclusion = ghRunApi?.conclusion ?? dbGhRun?.conclusion ?? null;
    const branch = ghRunApi?.head_branch ?? dbGhRun?.branch ?? repo.defaultBranch;
    const commitSha = ghRunApi?.head_sha ?? dbGhRun?.commitSha ?? null;
    const htmlUrl = ghRunApi?.html_url ?? dbGhRun?.htmlUrl ?? `${base}/actions/runs/${githubRunId}`;
    const runName = ghRunApi?.name ?? dbGhRun?.name ?? `Workflow #${githubRunId}`;
    const runNumber = ghRunApi?.run_number ?? dbGhRun?.runNumber ?? null;

    const jobsRaw =
      jobsAttempt && jobsAttempt.response.ok
        ? ((await jobsAttempt.response.json()) as {
            jobs?: Array<{
              id: number;
              name: string;
              status: string;
              conclusion: string | null;
              started_at: string | null;
              completed_at: string | null;
              html_url: string;
              steps?: Array<{
                number: number;
                name: string;
                status: string;
                conclusion: string | null;
              }>;
            }>;
          }).jobs ?? []
        : [];

    const jobsJson = jobsRaw.map((j) => ({
      id: j.id,
      name: j.name,
      status: j.status,
      conclusion: j.conclusion,
      startedAt: j.started_at,
      completedAt: j.completed_at,
      htmlUrl: j.html_url,
      steps: (j.steps ?? []).map((s) => ({
        number: s.number,
        name: s.name,
        status: s.status,
        conclusion: s.conclusion,
      })),
    }));

    const artifactsRaw =
      artifactsAttempt && artifactsAttempt.response.ok
        ? ((await artifactsAttempt.response.json()) as {
            artifacts?: Array<{
              id: number;
              name: string;
              size_in_bytes: number;
              expired: boolean;
            }>;
          }).artifacts ?? []
        : [];

    const artifactsStatus: Array<{
      id: number;
      name: string;
      sizeInBytes: number;
      expired: boolean;
      status: string;
      parsedTests: number;
    }> = [];

    const parsedTestResults: ParsedCiTestResult[] = [];
    let hasExpiredOnly = artifactsRaw.length > 0 && artifactsRaw.every((a) => a.expired);

    for (const art of artifactsRaw.slice(0, 8)) {
      if (art.expired) {
        artifactsStatus.push({
          id: art.id,
          name: art.name,
          sizeInBytes: art.size_in_bytes,
          expired: true,
          status: 'EXPIRED',
          parsedTests: 0,
        });
        continue;
      }
      if (art.size_in_bytes > 25 * 1024 * 1024) {
        artifactsStatus.push({
          id: art.id,
          name: art.name,
          sizeInBytes: art.size_in_bytes,
          expired: false,
          status: 'SKIPPED_TOO_LARGE',
          parsedTests: 0,
        });
        continue;
      }

      hasExpiredOnly = false;
      try {
        const zipRes = await this.githubService.fetchGitHubApi(
          userId,
          `${base}/actions/artifacts/${art.id}/zip`,
        );
        if (!zipRes.response.ok) {
          artifactsStatus.push({
            id: art.id,
            name: art.name,
            sizeInBytes: art.size_in_bytes,
            expired: false,
            status: 'DOWNLOAD_FAILED',
            parsedTests: 0,
          });
          continue;
        }
        const buf = Buffer.from(await zipRes.response.arrayBuffer());
        const entries = extractSafeReportFilesFromZip(buf);
        let parsedForArtifact = 0;
        for (const entry of entries) {
          const parsed = parseCiReportContent(entry.name, entry.content);
          if (parsed) {
            parsedTestResults.push(...parsed.results);
            parsedForArtifact += parsed.results.length;
          }
        }
        artifactsStatus.push({
          id: art.id,
          name: art.name,
          sizeInBytes: art.size_in_bytes,
          expired: false,
          status: parsedForArtifact > 0 ? 'PARSED' : 'NO_RECOGNIZED_REPORTS',
          parsedTests: parsedForArtifact,
        });
      } catch {
        artifactsStatus.push({
          id: art.id,
          name: art.name,
          sizeInBytes: art.size_in_bytes,
          expired: false,
          status: 'FAILED',
          parsedTests: 0,
        });
      }
    }

    const logChunks: string[] = [];
    if (parsedTestResults.length === 0 || conclusion === 'failure') {
      const targetJobs = [...jobsRaw]
        .sort((a, b) => {
          const aScore = a.conclusion === 'failure' ? 2 : /test|spec|jest|vitest|playwright|pytest/i.test(a.name) ? 1 : 0;
          const bScore = b.conclusion === 'failure' ? 2 : /test|spec|jest|vitest|playwright|pytest/i.test(b.name) ? 1 : 0;
          return bScore - aScore;
        })
        .slice(0, 2);

      for (const job of targetJobs) {
        try {
          const logRes = await this.githubService.fetchGitHubApi(
            userId,
            `${base}/actions/jobs/${job.id}/logs`,
          );
          if (logRes.response.ok) {
            const rawLog = await logRes.response.text();
            const excerpt = sanitizeCiLogExcerpt(rawLog);
            if (excerpt) {
              logChunks.push(`[${job.name}]\n${excerpt}`);
            }
          }
        } catch {
          // ignore unavailable logs
        }
      }
    }

    const totalCount = parsedTestResults.length;
    const passedCount = parsedTestResults.filter((r) => r.status === 'PASSED').length;
    const failedCount = parsedTestResults.filter((r) => r.status === 'FAILED').length;
    const skippedCount = parsedTestResults.filter((r) => r.status === 'SKIPPED').length;

    const mappedStatus: QaExecutionStatus =
      executionStatus !== 'completed'
        ? 'RUNNING'
        : failedCount > 0 || (conclusion && conclusion !== 'success' && conclusion !== 'skipped' && conclusion !== 'cancelled')
          ? 'FAILED'
          : conclusion === 'cancelled' || conclusion === 'skipped'
            ? 'SKIPPED'
            : 'PASSED';

    const reportProcessingStatus =
      parsedTestResults.length > 0
        ? 'PARSED'
        : hasExpiredOnly
          ? 'EXPIRED'
          : artifactsRaw.length === 0
            ? 'NO_ARTIFACTS'
            : 'NO_REPORTS';

    const resultStatus =
      executionStatus !== 'completed'
        ? 'RUNNING'
        : parsedTestResults.length > 0
          ? failedCount > 0
            ? 'FAILED'
            : 'PASSED'
          : conclusion === 'success'
            ? 'PASSED_NO_REPORTS'
            : conclusion === 'failure'
              ? 'FAILED_NO_REPORTS'
              : 'UNKNOWN';

    const durationMs = jobsRaw.reduce((sum, j) => {
      if (j.started_at && j.completed_at) {
        const diff = new Date(j.completed_at).getTime() - new Date(j.started_at).getTime();
        return diff > 0 ? sum + diff : sum;
      }
      return sum;
    }, 0) || null;

    const logsSummary =
      logChunks.length > 0
        ? logChunks.join('\n\n').slice(0, 4000)
        : `GitHub Run #${runNumber ?? githubRunId} (${runName}): ${conclusion ?? executionStatus}` +
          (totalCount > 0 ? ` · ${passedCount}/${totalCount} tests passed` : '');

    // Match parsed CI tests directly back to DiscoveredTestCase
    const discoveredRows =
      parsedTestResults.length > 0
        ? await this.prisma.discoveredTestCase.findMany({
            where: { repositoryId },
            select: {
              id: true,
              currentTitle: true,
              currentFilePath: true,
              fullTitle: true,
            },
          })
        : [];

    const clusterDiagCache = new Map<
      string,
      { analysis: string; suspectedFiles: string[] }
    >();
    let aiCallsUsed = 0;
    for (const r of parsedTestResults) {
      if (r.status !== 'FAILED') continue;
      const key = r.failureClusterKey ?? `err:${(r.errorMessage ?? '').slice(0, 80)}`;
      if (clusterDiagCache.has(key)) continue;
      if (aiCallsUsed < 5 && (r.errorMessage || r.stackTrace)) {
        aiCallsUsed += 1;
        const diag = await this.analyzeFailure(
          repositoryId,
          r.errorMessage,
          r.stackTrace,
        );
        clusterDiagCache.set(key, diag);
      } else {
        clusterDiagCache.set(key, {
          analysis: r.errorMessage
            ? `Failure: ${r.errorMessage}`
            : 'Test failed during CI execution.',
          suspectedFiles: r.filePath ? [r.filePath] : [],
        });
      }
    }

    const existingRun = existingQaRunId
      ? await this.prisma.qaTestRun.findUnique({ where: { id: existingQaRunId } })
      : await this.prisma.qaTestRun.findFirst({
          where: { repositoryId, githubRunId: String(githubRunId) },
        });

    const runPayload = {
      name: `${runName}${runNumber ? ` #${runNumber}` : ''}`,
      scopeType: 'REGRESSION',
      status: mappedStatus,
      executionStatus,
      resultStatus,
      reportProcessingStatus,
      branch,
      commitSha,
      environment: 'GitHub Actions CI',
      githubRunId: String(githubRunId),
      githubRunUrl: htmlUrl,
      totalCount,
      passedCount,
      failedCount,
      skippedCount,
      blockedCount: 0,
      errorCount: failedCount,
      durationMs,
      logsSummary,
      jobsJson: jobsJson as unknown as Prisma.InputJsonValue,
      artifactsJson: artifactsStatus as unknown as Prisma.InputJsonValue,
      completedAt: executionStatus === 'completed' ? new Date() : null,
    };

    const qaRun = existingRun
      ? await this.prisma.qaTestRun.update({
          where: { id: existingRun.id },
          data: runPayload,
        })
      : await this.prisma.qaTestRun.create({
          data: {
            ...runPayload,
            projectId: repo.projectId,
            repositoryId: repo.id,
            triggeredById: userId,
          },
        });

    if (parsedTestResults.length > 0) {
      await this.prisma.qaTestResult.deleteMany({
        where: { runId: qaRun.id },
      });

      const now = new Date();
      const resultCreateRows = parsedTestResults.slice(0, 400).map((r) => {
        const matchedDiscovered = discoveredRows.find(
          (d) =>
            (r.filePath &&
              d.currentFilePath === r.filePath &&
              d.currentTitle === r.testTitle) ||
            d.fullTitle === (r.suiteName ? `${r.suiteName} > ${r.testTitle}` : r.testTitle) ||
            d.currentTitle === r.testTitle,
        );
        const clusterKey = r.failureClusterKey ?? `err:${(r.errorMessage ?? '').slice(0, 80)}`;
        const diag = r.status === 'FAILED' ? clusterDiagCache.get(clusterKey) : undefined;

        return {
          runId: qaRun.id,
          discoveredTestCaseId: matchedDiscovered?.id ?? null,
          testTitle: r.testTitle,
          testFilePath: r.filePath,
          suiteName: r.suiteName,
          status: r.status,
          durationMs: r.durationMs,
          errorMessage: r.errorMessage,
          stackTrace: r.stackTrace,
          failureClusterKey: r.failureClusterKey,
          aiFailureAnalysis: diag?.analysis ?? null,
          suspectedFiles: diag?.suspectedFiles ?? [],
          executedById: userId,
          executedAt: now,
        };
      });

      for (let i = 0; i < resultCreateRows.length; i += 100) {
        await this.prisma.qaTestResult.createMany({
          data: resultCreateRows.slice(i, i + 100),
        });
      }
    }

    return this.prisma.qaTestRun.findUnique({
      where: { id: qaRun.id },
      include: {
        project: { select: { id: true, code: true, name: true } },
        repository: { select: { id: true, fullName: true } },
        results: {
          orderBy: [{ status: 'asc' }, { executedAt: 'desc' }],
        },
      },
    });
  }

  async createTrackerIssueFromResult(
    userId: string,
    resultId: string,
    dto: CreateIssueFromResultDto,
  ) {
    const result = await this.prisma.qaTestResult.findUnique({
      where: { id: resultId },
      include: {
        run: {
          select: {
            id: true,
            name: true,
            branch: true,
            githubRunUrl: true,
            projectId: true,
            repositoryId: true,
            project: {
              select: {
                id: true,
                azureConnection: { select: { id: true } },
                repositories: { take: 1, select: { id: true, owner: true, repo: true } },
              },
            },
            repository: { select: { id: true, owner: true, repo: true } },
          },
        },
      },
    });
    if (!result) throw new NotFoundException('CI test result not found.');

    const title = `CI Failure: ${result.testTitle || result.run.name}`;
    const bodyParts = [
      `Run: ${result.run.name}${result.run.branch ? ` (${result.run.branch})` : ''}`,
      result.testFilePath ? `File: ${result.testFilePath}` : '',
      result.errorMessage ? `Error:\n${result.errorMessage}` : '',
      result.aiFailureAnalysis ? `AI Root Cause:\n${result.aiFailureAnalysis}` : '',
      result.suspectedFiles.length > 0
        ? `Suspected Files: ${result.suspectedFiles.join(', ')}`
        : '',
      result.run.githubRunUrl ? `Workflow Run: ${result.run.githubRunUrl}` : '',
    ].filter(Boolean);

    if (dto.target === 'AZURE_DEVOPS') {
      const connId = result.run.project.azureConnection?.id;
      if (!connId) {
        throw new BadRequestException(
          'No Azure DevOps board is connected to this project.',
        );
      }

      const res = await this.azureDevopsService.createWorkItemsFromAiTickets(
        userId,
        {
          azureConnectionId: connId,
          tickets: [
            {
              ref: result.id.slice(0, 8),
              workItemType: 'Bug',
              title,
              description: bodyParts.join('\n\n'),
              priority: 2,
              tags: 'QA;AutomatedCI',
            },
          ],
        },
      );

      const created = res.createdItems[0];
      if (!created) {
        throw new BadRequestException(
          res.errors[0]?.error || 'Failed to create Bug in Azure DevOps.',
        );
      }

      return this.prisma.qaTestResult.update({
        where: { id: result.id },
        data: {
          externalIssueUrl: created.url,
          externalIssueLabel: `AB#${created.externalId}`,
        },
      });
    }

    const repo = result.run.repository ?? result.run.project.repositories[0];
    if (!repo) {
      throw new BadRequestException(
        'No GitHub repository is connected to this project.',
      );
    }

    const issueBody = [
      ...bodyParts,
      result.stackTrace ? `\`\`\`\n${result.stackTrace.slice(0, 2000)}\n\`\`\`` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    const issueRes = await this.githubService.fetchGitHubApi(
      userId,
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/issues`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          body: issueBody,
          labels: ['bug', 'ci-failure'],
        }),
      },
    );

    if (!issueRes.response.ok) {
      const errText = await issueRes.response.text().catch(() => '');
      throw new BadRequestException(
        `GitHub issue creation failed: ${errText.slice(0, 160) || issueRes.response.status}`,
      );
    }

    const issueJson = (await issueRes.response.json()) as {
      number: number;
      html_url: string;
    };

    return this.prisma.qaTestResult.update({
      where: { id: result.id },
      data: {
        externalIssueUrl: issueJson.html_url,
        externalIssueLabel: `GH#${issueJson.number}`,
      },
    });
  }

  async updateReleaseQaSignOff(releaseId: string, dto: QaSignOffDto) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id: releaseId },
      select: { id: true },
    });
    if (!release) throw new NotFoundException('Release not found.');

    return this.prisma.projectRelease.update({
      where: { id: releaseId },
      data: {
        qaSignOffStatus: dto.qaSignOffStatus,
        ...(dto.qaSummary !== undefined ? { qaSummary: dto.qaSummary } : {}),
      },
    });
  }

  async listDiscoveredTests(filters: {
    projectId?: string;
    repositoryId?: string;
    branch?: string;
    category?: string;
    framework?: string;
    search?: string;
  }) {
    const q = filters.search?.trim();
    const versions = await this.prisma.discoveredTestCaseVersion.findMany({
      where: {
        isLatestOnBranch: true,
        isDeletedInBranch: false,
        ...(filters.repositoryId ? { repositoryId: filters.repositoryId } : {}),
        ...(filters.branch ? { branch: filters.branch } : {}),
        ...(filters.category
          ? { testCategory: filters.category as QaTestType }
          : {}),
        ...(filters.framework ? { framework: filters.framework } : {}),
        ...(filters.projectId
          ? { discoveredTestCase: { projectId: filters.projectId } }
          : {}),
        ...(q
          ? {
              OR: [
                { fullTitle: { contains: q, mode: 'insensitive' } },
                { filePath: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        discoveredTestCase: {
          select: {
            id: true,
            externalKey: true,
            projectId: true,
            repositoryId: true,
            frameworkConfidence: true,
            isParameterized: true,
            repository: {
              select: { id: true, fullName: true, defaultBranch: true },
            },
            testResults: {
              orderBy: { executedAt: 'desc' },
              take: 1,
              select: {
                status: true,
                durationMs: true,
                executedAt: true,
              },
            },
          },
        },
      },
      orderBy: [{ filePath: 'asc' }, { lineNumber: 'asc' }],
      take: 600,
    });

    return {
      tests: versions.map((v) => ({
        id: v.discoveredTestCase.id,
        versionId: v.id,
        externalKey: v.discoveredTestCase.externalKey,
        projectId: v.discoveredTestCase.projectId,
        repositoryId: v.discoveredTestCase.repositoryId,
        repository: v.discoveredTestCase.repository,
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
        latestResult: v.discoveredTestCase.testResults[0] ?? null,
      })),
    };
  }
}
