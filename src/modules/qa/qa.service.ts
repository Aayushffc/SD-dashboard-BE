import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { QaExecutionStatus } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AzureDevopsService } from '../azure-devops/azure-devops.service.js';
import { GithubService } from '../github/github.service.js';
import { RepoIntelligenceService } from '../github/repo-intelligence.service.js';
import type {
  AiGenerateQaPlanDto,
  CreateManualRunDto,
  CreateQaDefectDto,
  CreateQaSuiteDto,
  CreateQaTestCaseDto,
  PushDefectDto,
  QaSignOffDto,
  TriggerCiTestRunDto,
  UpdateQaDefectDto,
  UpdateQaSuiteDto,
  UpdateQaTestCaseDto,
  UpdateTestProfileDto,
} from './dto/qa.dto.js';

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
      modules,
      workItems,
      testProfiles,
      suites,
      testCases,
      runs,
      defects,
      releases,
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
              projectId: true,
            },
          },
          azureConnection: { select: { id: true, azureProject: true } },
        },
      }),
      this.prisma.platformModule.findMany({
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        select: { id: true, code: true, name: true },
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
      this.prisma.qaTestSuite.findMany({
        where: whereProject,
        include: {
          project: { select: { id: true, code: true, name: true } },
          module: { select: { id: true, code: true, name: true } },
          repository: { select: { id: true, fullName: true } },
          cases: {
            orderBy: { sortOrder: 'asc' },
            include: {
              testCase: {
                select: {
                  id: true,
                  code: true,
                  title: true,
                  testType: true,
                  automationStatus: true,
                  lastStatus: true,
                  priority: true,
                },
              },
            },
          },
          _count: { select: { cases: true, runs: true } },
        },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.qaTestCase.findMany({
        where: whereProject,
        include: {
          project: { select: { id: true, code: true, name: true } },
          module: { select: { id: true, code: true, name: true } },
          repository: { select: { id: true, fullName: true } },
          azureWorkItem: {
            select: { id: true, externalId: true, title: true, state: true },
          },
          suites: { select: { suiteId: true } },
        },
        orderBy: { updatedAt: 'desc' },
        take: 250,
      }),
      this.prisma.qaTestRun.findMany({
        where: whereProject,
        include: {
          project: { select: { id: true, code: true, name: true } },
          suite: { select: { id: true, code: true, name: true } },
          repository: { select: { id: true, fullName: true } },
          release: { select: { id: true, name: true, version: true } },
          triggeredBy: { select: { id: true, name: true } },
          results: {
            include: {
              testCase: { select: { id: true, code: true, title: true } },
            },
          },
        },
        orderBy: { startedAt: 'desc' },
        take: 40,
      }),
      this.prisma.qaDefect.findMany({
        where: whereProject,
        include: {
          project: { select: { id: true, code: true, name: true } },
          module: { select: { id: true, code: true, name: true } },
          testCase: { select: { id: true, code: true, title: true } },
          repository: { select: { id: true, fullName: true } },
          reportedBy: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 100,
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
    ]);

    const totalCases = testCases.length;
    const passedCases = testCases.filter((c) => c.lastStatus === 'PASSED').length;
    const failedCases = testCases.filter((c) => c.lastStatus === 'FAILED').length;
    const automatedCases = testCases.filter(
      (c) => c.automationStatus === 'AUTOMATED',
    ).length;
    const executedCases = testCases.filter((c) => c.lastStatus !== 'PENDING').length;
    const passRate =
      executedCases > 0 ? Math.round((passedCases / executedCases) * 100) : 0;
    const openDefects = defects.filter(
      (d) => d.status === 'OPEN' || d.status === 'IN_PROGRESS',
    ).length;
    const criticalDefects = defects.filter(
      (d) =>
        (d.status === 'OPEN' || d.status === 'IN_PROGRESS') &&
        (d.severity === 'CRITICAL' || d.severity === 'HIGH'),
    ).length;

    return {
      projects,
      modules,
      workItems,
      testProfiles,
      suites,
      testCases,
      runs,
      defects,
      releases,
      metrics: {
        totalCases,
        automatedCases,
        executedCases,
        passedCases,
        failedCases,
        passRate,
        totalSuites: suites.length,
        openDefects,
        criticalDefects,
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
        'Test profile not found for this repository. Index the repository first.',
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

  async createSuite(userId: string, dto: CreateQaSuiteDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      select: { id: true },
    });
    if (!project) throw new NotFoundException('Project not found.');

    const count = await this.prisma.qaTestSuite.count({
      where: { projectId: dto.projectId },
    });
    const code =
      dto.code?.trim().toUpperCase() ||
      `SUITE-${String(count + 1).padStart(3, '0')}`;

    return this.prisma.qaTestSuite.create({
      data: {
        projectId: dto.projectId,
        code,
        name: dto.name,
        description: dto.description ?? null,
        suiteType: dto.suiteType,
        moduleId: dto.moduleId ?? null,
        repositoryId: dto.repositoryId ?? null,
        createdById: userId,
        ...(dto.testCaseIds && dto.testCaseIds.length > 0
          ? {
              cases: {
                create: dto.testCaseIds.map((testCaseId, idx) => ({
                  testCaseId,
                  sortOrder: idx,
                })),
              },
            }
          : {}),
      },
    });
  }

  async updateSuite(suiteId: string, dto: UpdateQaSuiteDto) {
    const existing = await this.prisma.qaTestSuite.findUnique({
      where: { id: suiteId },
    });
    if (!existing) throw new NotFoundException('Test suite not found.');

    if (dto.testCaseIds !== undefined) {
      await this.prisma.qaSuiteCase.deleteMany({ where: { suiteId } });
      if (dto.testCaseIds.length > 0) {
        await this.prisma.qaSuiteCase.createMany({
          data: dto.testCaseIds.map((testCaseId, idx) => ({
            suiteId,
            testCaseId,
            sortOrder: idx,
          })),
        });
      }
    }

    return this.prisma.qaTestSuite.update({
      where: { id: suiteId },
      data: {
        ...(dto.code !== undefined ? { code: dto.code.trim().toUpperCase() } : {}),
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.suiteType !== undefined ? { suiteType: dto.suiteType } : {}),
        ...(dto.moduleId !== undefined ? { moduleId: dto.moduleId } : {}),
        ...(dto.repositoryId !== undefined ? { repositoryId: dto.repositoryId } : {}),
      },
    });
  }

  async deleteSuite(suiteId: string) {
    const existing = await this.prisma.qaTestSuite.findUnique({
      where: { id: suiteId },
    });
    if (!existing) throw new NotFoundException('Test suite not found.');
    await this.prisma.qaTestSuite.delete({ where: { id: suiteId } });
    return { deleted: true };
  }

  async createTestCase(userId: string, dto: CreateQaTestCaseDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      select: { id: true },
    });
    if (!project) throw new NotFoundException('Project not found.');

    const count = await this.prisma.qaTestCase.count({
      where: { projectId: dto.projectId },
    });
    const code =
      dto.code?.trim().toUpperCase() ||
      `TC-${String(count + 1).padStart(3, '0')}`;

    return this.prisma.qaTestCase.create({
      data: {
        projectId: dto.projectId,
        code,
        title: dto.title,
        description: dto.description ?? null,
        preconditions: dto.preconditions,
        steps: dto.steps,
        expectedResult: dto.expectedResult,
        testData: dto.testData ?? null,
        priority: dto.priority,
        severity: dto.severity,
        testType: dto.testType,
        automationStatus: dto.automationStatus,
        framework: dto.framework ?? null,
        automatedFilePath: dto.automatedFilePath ?? null,
        versionTag: dto.versionTag ?? null,
        branchName: dto.branchName ?? null,
        pullRequestNumber: dto.pullRequestNumber ?? null,
        moduleId: dto.moduleId ?? null,
        repositoryId: dto.repositoryId ?? null,
        azureWorkItemId: dto.azureWorkItemId ?? null,
        createdById: userId,
        ...(dto.suiteIds && dto.suiteIds.length > 0
          ? {
              suites: {
                create: dto.suiteIds.map((suiteId, idx) => ({
                  suiteId,
                  sortOrder: idx,
                })),
              },
            }
          : {}),
      },
    });
  }

  async updateTestCase(caseId: string, dto: UpdateQaTestCaseDto) {
    const existing = await this.prisma.qaTestCase.findUnique({
      where: { id: caseId },
    });
    if (!existing) throw new NotFoundException('Test case not found.');

    if (dto.suiteIds !== undefined) {
      await this.prisma.qaSuiteCase.deleteMany({ where: { testCaseId: caseId } });
      if (dto.suiteIds.length > 0) {
        await this.prisma.qaSuiteCase.createMany({
          data: dto.suiteIds.map((suiteId, idx) => ({
            suiteId,
            testCaseId: caseId,
            sortOrder: idx,
          })),
        });
      }
    }

    return this.prisma.qaTestCase.update({
      where: { id: caseId },
      data: {
        ...(dto.code !== undefined ? { code: dto.code.trim().toUpperCase() } : {}),
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.preconditions !== undefined ? { preconditions: dto.preconditions } : {}),
        ...(dto.steps !== undefined ? { steps: dto.steps } : {}),
        ...(dto.expectedResult !== undefined ? { expectedResult: dto.expectedResult } : {}),
        ...(dto.testData !== undefined ? { testData: dto.testData } : {}),
        ...(dto.priority !== undefined ? { priority: dto.priority } : {}),
        ...(dto.severity !== undefined ? { severity: dto.severity } : {}),
        ...(dto.testType !== undefined ? { testType: dto.testType } : {}),
        ...(dto.automationStatus !== undefined
          ? { automationStatus: dto.automationStatus }
          : {}),
        ...(dto.framework !== undefined ? { framework: dto.framework } : {}),
        ...(dto.automatedFilePath !== undefined
          ? { automatedFilePath: dto.automatedFilePath }
          : {}),
        ...(dto.versionTag !== undefined ? { versionTag: dto.versionTag } : {}),
        ...(dto.branchName !== undefined ? { branchName: dto.branchName } : {}),
        ...(dto.pullRequestNumber !== undefined
          ? { pullRequestNumber: dto.pullRequestNumber }
          : {}),
        ...(dto.moduleId !== undefined ? { moduleId: dto.moduleId } : {}),
        ...(dto.repositoryId !== undefined ? { repositoryId: dto.repositoryId } : {}),
        ...(dto.azureWorkItemId !== undefined
          ? { azureWorkItemId: dto.azureWorkItemId }
          : {}),
      },
    });
  }

  async deleteTestCase(caseId: string) {
    const existing = await this.prisma.qaTestCase.findUnique({
      where: { id: caseId },
    });
    if (!existing) throw new NotFoundException('Test case not found.');
    await this.prisma.qaTestCase.delete({ where: { id: caseId } });
    return { deleted: true };
  }

  async generateAiTestPlan(userId: string, dto: AiGenerateQaPlanDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      select: { id: true, code: true, name: true, description: true, techStack: true },
    });
    if (!project) throw new NotFoundException('Project not found.');

    const [mod, workItem, pr, testFiles] = await Promise.all([
      dto.moduleId
        ? this.prisma.platformModule.findUnique({
            where: { id: dto.moduleId },
            select: { id: true, code: true, name: true, description: true, functionalities: true },
          })
        : Promise.resolve(null),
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
    ]);

    const searchQuery = [
      dto.prompt,
      mod?.name,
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

    const generatedSpecs: Array<{
      title: string;
      description: string;
      preconditions: string[];
      steps: Array<{ step: string; expected: string }>;
      expectedResult: string;
      testData: string;
      priority: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
      testType: 'UNIT' | 'INTEGRATION' | 'API' | 'E2E' | 'MANUAL' | 'SECURITY';
      automationStatus: 'MANUAL' | 'AUTOMATED' | 'PLANNED';
      automatedFilePath: string | null;
    }> = [];

    const { apiKey, model } = this.getGroqConfig();
    if (apiKey) {
      try {
        const prompt = `Generate a practical QA test plan (4 to 6 test cases) for project "${project.name}".
Context:
- Module: ${mod ? `${mod.code} ${mod.name}: ${mod.description}` : 'General'}
- Work Item: ${workItem ? `#${workItem.externalId} (${workItem.workItemType}) ${workItem.title}` : 'None'}
- Pull Request: ${pr ? `#${pr.prNumber} ${pr.title} | Files: ${pr.changedFiles.slice(0, 12).join(', ')}` : 'None'}
- Existing test files: ${testFiles.map((f) => f.path).join(', ') || 'None indexed'}
- Code/Doc context: ${semanticHits.map((h) => `${h.filePath}:${h.startLine} (${h.symbolName ?? h.chunkType})`).join(', ') || 'None'}
- User instructions: ${dto.prompt || 'Cover happy paths, validation errors, permissions, and regression edge cases.'}
- Target test types: ${(dto.targetTypes ?? ['API', 'INTEGRATION', 'E2E', 'MANUAL']).join(', ')}

Return strict JSON:
{
  "cases": [
    {
      "title": "Short verifiable title",
      "description": "1-2 sentences",
      "preconditions": ["precondition 1"],
      "steps": [{ "step": "Action", "expected": "Expected check" }],
      "expectedResult": "Overall pass criteria",
      "testData": "Sample payload or preconditions",
      "priority": "CRITICAL" | "HIGH" | "MEDIUM" | "LOW",
      "testType": "UNIT" | "INTEGRATION" | "API" | "E2E" | "MANUAL" | "SECURITY",
      "automationStatus": "MANUAL" | "AUTOMATED" | "PLANNED",
      "automatedFilePath": "matching test file path or null"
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
            const parsed = JSON.parse(raw) as { cases?: typeof generatedSpecs };
            if (Array.isArray(parsed.cases)) {
              for (const item of parsed.cases.slice(0, 8)) {
                if (item?.title && item?.expectedResult) {
                  generatedSpecs.push(item);
                }
              }
            }
          }
        }
      } catch (err) {
        this.logger.warn(
          `Groq AI test plan fallback: ${err instanceof Error ? err.message : 'unknown'}`,
        );
      }
    }

    if (generatedSpecs.length === 0) {
      const subject =
        workItem?.title || pr?.title || mod?.name || dto.prompt || project.name;
      generatedSpecs.push(
        {
          title: `Verify primary flow for ${subject}`,
          description: `Validate happy-path behavior and persistence for ${subject}.`,
          preconditions: ['Authenticated workspace user', 'Database seeded / reachable'],
          steps: [
            { step: 'Trigger main action with valid payload', expected: 'HTTP 200/201 returned' },
            { step: 'Reload view and inspect saved state', expected: 'Changes persist cleanly' },
          ],
          expectedResult: 'Primary operation succeeds and state persists.',
          testData: 'Valid authenticated request payload',
          priority: 'HIGH',
          testType: 'API',
          automationStatus: testFiles.length > 0 ? 'PLANNED' : 'MANUAL',
          automatedFilePath: testFiles[0]?.path ?? null,
        },
        {
          title: `Verify RBAC permission & validation guards for ${subject}`,
          description: 'Ensure unauthorized roles and invalid payloads are rejected cleanly.',
          preconditions: ['Viewer / unauthorized account available'],
          steps: [
            { step: 'Submit malformed input', expected: '400 Bad Request with field validation message' },
            { step: 'Submit write request as Viewer', expected: '403 Forbidden returned' },
          ],
          expectedResult: 'Access control and schema validation block invalid actions.',
          testData: 'Empty required fields + Viewer JWT',
          priority: 'CRITICAL',
          testType: 'SECURITY',
          automationStatus: 'PLANNED',
          automatedFilePath: null,
        },
      );
    }

    let targetSuiteId = dto.suiteId ?? null;
    if (!targetSuiteId && dto.suiteName?.trim()) {
      const createdSuite = await this.createSuite(userId, {
        projectId: dto.projectId,
        name: dto.suiteName.trim(),
        suiteType: 'INTEGRATION',
        moduleId: dto.moduleId ?? null,
        repositoryId: dto.repositoryId ?? null,
      });
      targetSuiteId = createdSuite.id;
    }

    const existingCount = await this.prisma.qaTestCase.count({
      where: { projectId: dto.projectId },
    });

    const createdCases = [];
    for (let i = 0; i < generatedSpecs.length; i += 1) {
      const spec = generatedSpecs[i];
      const created = await this.prisma.qaTestCase.create({
        data: {
          projectId: dto.projectId,
          code: `TC-AI-${String(existingCount + i + 1).padStart(3, '0')}`,
          title: spec.title.slice(0, 200),
          description: spec.description,
          preconditions: spec.preconditions ?? [],
          steps: spec.steps ?? [],
          expectedResult: spec.expectedResult,
          testData: spec.testData ?? null,
          priority: spec.priority ?? 'MEDIUM',
          severity: spec.priority ?? 'MEDIUM',
          testType: spec.testType ?? 'MANUAL',
          automationStatus: spec.automationStatus ?? 'PLANNED',
          automatedFilePath: spec.automatedFilePath ?? null,
          moduleId: dto.moduleId ?? null,
          repositoryId: dto.repositoryId ?? null,
          azureWorkItemId: dto.azureWorkItemId ?? null,
          pullRequestNumber: dto.pullRequestNumber ?? null,
          isAiGenerated: true,
          createdById: userId,
          ...(targetSuiteId
            ? { suites: { create: { suiteId: targetSuiteId, sortOrder: i } } }
            : {}),
        },
      });
      createdCases.push(created);
    }

    return {
      createdCount: createdCases.length,
      suiteId: targetSuiteId,
      cases: createdCases,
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
        : 'Test failed during execution; inspect notes and logs for root cause.',
      suspectedFiles: fileMatches,
    };
  }

  async recordManualRun(userId: string, dto: CreateManualRunDto) {
    const counts = {
      PASSED: 0,
      FAILED: 0,
      BLOCKED: 0,
      SKIPPED: 0,
      PENDING: 0,
      RUNNING: 0,
    };
    for (const r of dto.results) {
      counts[r.status] = (counts[r.status] ?? 0) + 1;
    }

    const overallStatus: QaExecutionStatus =
      counts.FAILED > 0
        ? 'FAILED'
        : counts.BLOCKED > 0
          ? 'BLOCKED'
          : counts.PASSED > 0
            ? 'PASSED'
            : 'SKIPPED';

    const now = new Date();
    const enrichedResults = await Promise.all(
      dto.results.map(async (r) => {
        if (r.status === 'FAILED' && (r.errorMessage || r.stackTrace)) {
          const diag = await this.analyzeFailure(
            dto.repositoryId,
            r.errorMessage,
            r.stackTrace,
          );
          return { ...r, ...diag };
        }
        return { ...r, analysis: null as string | null, suspectedFiles: [] as string[] };
      }),
    );

    const run = await this.prisma.qaTestRun.create({
      data: {
        projectId: dto.projectId,
        name:
          dto.name?.trim() ||
          `${dto.scopeType} QA Run (${new Date().toISOString().slice(0, 10)})`,
        executionMode: 'MANUAL',
        scopeType: dto.scopeType,
        scopeRef: dto.scopeRef ?? null,
        status: overallStatus,
        suiteId: dto.suiteId ?? null,
        repositoryId: dto.repositoryId ?? null,
        releaseId: dto.releaseId ?? null,
        branch: dto.branch ?? null,
        environment: dto.environment ?? 'Manual QA',
        totalCount: dto.results.length,
        passedCount: counts.PASSED,
        failedCount: counts.FAILED,
        blockedCount: counts.BLOCKED,
        skippedCount: counts.SKIPPED,
        triggeredById: userId,
        completedAt: now,
        results: {
          create: enrichedResults.map((r) => ({
            testCaseId: r.testCaseId,
            status: r.status,
            durationMs: r.durationMs ?? null,
            notes: r.notes ?? null,
            errorMessage: r.errorMessage ?? null,
            stackTrace: r.stackTrace ?? null,
            evidenceUrls: r.evidenceUrls ?? [],
            aiFailureAnalysis: r.analysis,
            suspectedFiles: r.suspectedFiles,
            executedById: userId,
            executedAt: now,
          })),
        },
      },
      include: { results: true },
    });

    await Promise.all(
      dto.results.map((r) =>
        this.prisma.qaTestCase.updateMany({
          where: { id: r.testCaseId },
          data: { lastStatus: r.status, lastRunAt: now },
        }),
      ),
    );

    return run;
  }

  async triggerCiTestRun(userId: string, dto: TriggerCiTestRunDto) {
    const dispatchRes = await this.githubService.dispatchWorkflow(
      userId,
      dto.repositoryId,
      String(dto.workflowId),
      { ref: dto.ref, inputs: dto.inputs },
    );

    const run = await this.prisma.qaTestRun.create({
      data: {
        projectId: dto.projectId,
        repositoryId: dto.repositoryId,
        suiteId: dto.suiteId ?? null,
        releaseId: dto.releaseId ?? null,
        name:
          dto.name?.trim() ||
          `CI Test Run · ${dispatchRes.fullName} (${dto.ref})`,
        executionMode: 'AUTOMATED_CI',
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

    return run;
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

    const latestGhRun = await this.prisma.gitHubWorkflowRun.findFirst({
      where: {
        repositoryId: run.repositoryId,
        ...(run.branch ? { branch: run.branch } : {}),
      },
      orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
    });

    if (!latestGhRun) {
      return run;
    }

    const mappedStatus: QaExecutionStatus =
      latestGhRun.status === 'completed'
        ? latestGhRun.conclusion === 'success'
          ? 'PASSED'
          : latestGhRun.conclusion === 'cancelled' || latestGhRun.conclusion === 'skipped'
            ? 'SKIPPED'
            : 'FAILED'
        : 'RUNNING';

    return this.prisma.qaTestRun.update({
      where: { id: run.id },
      data: {
        status: mappedStatus,
        githubRunId: latestGhRun.githubRunId,
        githubRunUrl: latestGhRun.htmlUrl,
        commitSha: latestGhRun.commitSha,
        completedAt: latestGhRun.status === 'completed' ? new Date() : null,
        logsSummary: `GitHub Run #${latestGhRun.runNumber ?? latestGhRun.githubRunId} (${latestGhRun.name}): ${latestGhRun.conclusion ?? latestGhRun.status}`,
      },
    });
  }

  async createDefect(userId: string, dto: CreateQaDefectDto) {
    const count = await this.prisma.qaDefect.count({
      where: { projectId: dto.projectId },
    });
    const code = `DEF-${String(count + 1).padStart(3, '0')}`;

    const diag =
      dto.stackTrace || dto.description
        ? await this.analyzeFailure(
            dto.repositoryId,
            dto.title,
            dto.stackTrace || dto.description,
          )
        : { analysis: null, suspectedFiles: [] };

    const commits = dto.repositoryId
      ? await this.prisma.repoCommit.findMany({
          where: { repositoryId: dto.repositoryId },
          orderBy: { committedAt: 'desc' },
          take: 4,
          select: { sha: true, message: true },
        })
      : [];

    return this.prisma.qaDefect.create({
      data: {
        projectId: dto.projectId,
        code,
        title: dto.title,
        description: dto.description,
        severity: dto.severity,
        status: dto.status,
        reproductionSteps: dto.reproductionSteps ?? null,
        stackTrace: dto.stackTrace ?? null,
        aiRootCause: diag.analysis,
        suspectedCommits: commits.map(
          (c) => `${c.sha.slice(0, 7)}: ${c.message.split('\n')[0]}`,
        ),
        moduleId: dto.moduleId ?? null,
        testCaseId: dto.testCaseId ?? null,
        runId: dto.runId ?? null,
        resultId: dto.resultId ?? null,
        repositoryId: dto.repositoryId ?? null,
        reportedById: userId,
      },
    });
  }

  async updateDefect(defectId: string, dto: UpdateQaDefectDto) {
    const existing = await this.prisma.qaDefect.findUnique({
      where: { id: defectId },
    });
    if (!existing) throw new NotFoundException('Defect not found.');

    return this.prisma.qaDefect.update({
      where: { id: defectId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.severity !== undefined ? { severity: dto.severity } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.reproductionSteps !== undefined
          ? { reproductionSteps: dto.reproductionSteps }
          : {}),
      },
    });
  }

  async pushDefectToTracker(
    userId: string,
    defectId: string,
    dto: PushDefectDto,
  ) {
    const defect = await this.prisma.qaDefect.findUnique({
      where: { id: defectId },
      include: {
        project: {
          select: {
            id: true,
            azureConnection: { select: { id: true } },
            repositories: { take: 1, select: { id: true, owner: true, repo: true } },
          },
        },
        repository: { select: { id: true, owner: true, repo: true } },
      },
    });
    if (!defect) throw new NotFoundException('Defect not found.');

    if (dto.target === 'AZURE_DEVOPS') {
      const connId = defect.project.azureConnection?.id;
      if (!connId) {
        throw new BadRequestException(
          'No Azure DevOps board is connected to this project.',
        );
      }
      const priorityNum =
        defect.severity === 'CRITICAL'
          ? 1
          : defect.severity === 'HIGH'
            ? 2
            : defect.severity === 'MEDIUM'
              ? 3
              : 4;

      const res = await this.azureDevopsService.createWorkItemsFromAiTickets(
        userId,
        {
          azureConnectionId: connId,
          tickets: [
            {
              ref: defect.code,
              workItemType: 'Bug',
              title: `[${defect.code}] ${defect.title}`,
              description: [
                defect.description,
                defect.reproductionSteps
                  ? `Reproduction:\n${defect.reproductionSteps}`
                  : '',
                defect.aiRootCause ? `AI Analysis:\n${defect.aiRootCause}` : '',
              ]
                .filter(Boolean)
                .join('\n\n'),
              priority: priorityNum,
              tags: 'QA;EngOps',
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

      return this.prisma.qaDefect.update({
        where: { id: defect.id },
        data: {
          azureWorkItemId: created.externalId,
          azureWorkItemUrl: created.url,
        },
      });
    }

    const repo = defect.repository ?? defect.project.repositories[0];
    if (!repo) {
      throw new BadRequestException(
        'No GitHub repository is connected to this project.',
      );
    }

    const bodyLines = [
      defect.description,
      defect.reproductionSteps
        ? `### Reproduction Steps\n${defect.reproductionSteps}`
        : '',
      defect.aiRootCause ? `### AI Root Cause Hint\n${defect.aiRootCause}` : '',
      defect.stackTrace ? `\`\`\`\n${defect.stackTrace.slice(0, 2000)}\n\`\`\`` : '',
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
          title: `[${defect.code}] ${defect.title}`,
          body: bodyLines,
          labels: ['bug', 'qa'],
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

    return this.prisma.qaDefect.update({
      where: { id: defect.id },
      data: {
        githubIssueNumber: issueJson.number,
        githubIssueUrl: issueJson.html_url,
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
}
