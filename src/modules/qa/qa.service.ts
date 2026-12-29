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
  CreateManualRunDto,
  CreateQaDefectDto,
  CreateQaSuiteDto,
  CreateQaTestCaseDto,
  LinkDiscoveredTestDto,
  PromoteDiscoveredTestsDto,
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
      workItems,
      testProfiles,
      suites,
      testCases,
      runs,
      defects,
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
              projectId: true,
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
      this.prisma.qaTestSuite.findMany({
        where: whereProject,
        include: {
          project: { select: { id: true, code: true, name: true } },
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
          repository: { select: { id: true, fullName: true } },
          azureWorkItem: {
            select: { id: true, externalId: true, title: true, state: true },
          },
          suites: { select: { suiteId: true } },
          automationMappings: {
            where: { isActive: true },
            select: {
              id: true,
              mappingType: true,
              discoveredTestCase: {
                select: {
                  id: true,
                  currentTitle: true,
                  currentFilePath: true,
                  framework: true,
                  testCategory: true,
                  currentModifier: true,
                },
              },
            },
          },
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
      qaMappings: v.discoveredTestCase.qaMappings,
    }));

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
      workItems,
      testProfiles,
      suites,
      testCases,
      runs,
      defects,
      releases,
      discoveredTests,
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
        totalDiscoveredTests: discoveredTests.length,
        discoveredSkippedCount: discoveredTests.filter(
          (t) => t.modifier === 'SKIPPED' || t.modifier === 'DISABLED',
        ).length,
        discoveredFocusedCount: discoveredTests.filter(
          (t) => t.modifier === 'FOCUSED',
        ).length,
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

    const [workItem, pr, testFiles] = await Promise.all([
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
- Project documentation and code context should guide the test plan.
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
        workItem?.title || pr?.title || dto.prompt || project.name;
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
          include: {
            testCase: { select: { id: true, code: true, title: true } },
          },
        },
      },
    });
    if (existing) {
      return { run: existing, ingested: true };
    }

    // Read-only live jobs preview if not yet ingested into QaTestRun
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
        executionMode: 'AUTOMATED_CI' as const,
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

    // Fetch sanitized job logs excerpt when no structured test artifacts were found (or on failed runs)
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

    // Match parsed tests back to DiscoveredTestCase + QaTestCase via QaTestAutomationMapping
    const discoveredRows =
      parsedTestResults.length > 0
        ? await this.prisma.discoveredTestCase.findMany({
            where: { repositoryId },
            select: {
              id: true,
              currentTitle: true,
              currentFilePath: true,
              fullTitle: true,
              qaMappings: {
                where: { isActive: true },
                select: { qaTestCaseId: true },
              },
            },
          })
        : [];

    // Cluster failures before calling AI (at most 5 unique error clusters per run)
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
      executionMode: 'AUTOMATED_CI' as const,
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
      const matchedCaseUpdates = new Map<string, QaExecutionStatus>();

      const resultCreateRows = parsedTestResults.slice(0, 400).map((r) => {
        const matchedDiscovered = discoveredRows.find(
          (d) =>
            (r.filePath &&
              d.currentFilePath === r.filePath &&
              d.currentTitle === r.testTitle) ||
            d.fullTitle === (r.suiteName ? `${r.suiteName} > ${r.testTitle}` : r.testTitle) ||
            d.currentTitle === r.testTitle,
        );
        const linkedQaId = matchedDiscovered?.qaMappings[0]?.qaTestCaseId ?? null;
        if (linkedQaId) {
          matchedCaseUpdates.set(linkedQaId, r.status);
        }
        const clusterKey = r.failureClusterKey ?? `err:${(r.errorMessage ?? '').slice(0, 80)}`;
        const diag = r.status === 'FAILED' ? clusterDiagCache.get(clusterKey) : undefined;

        return {
          runId: qaRun.id,
          testCaseId: linkedQaId,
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

      if (matchedCaseUpdates.size > 0) {
        await Promise.all(
          Array.from(matchedCaseUpdates.entries()).map(([tcId, st]) =>
            this.prisma.qaTestCase.updateMany({
              where: { id: tcId },
              data: { lastStatus: st, lastRunAt: now },
            }),
          ),
        );
      }
    }

    return this.prisma.qaTestRun.findUnique({
      where: { id: qaRun.id },
      include: {
        project: { select: { id: true, code: true, name: true } },
        repository: { select: { id: true, fullName: true } },
        results: {
          orderBy: [{ status: 'asc' }, { executedAt: 'desc' }],
          include: {
            testCase: { select: { id: true, code: true, title: true } },
          },
        },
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
        qaMappings: v.discoveredTestCase.qaMappings,
      })),
    };
  }

  async promoteDiscoveredTests(userId: string, dto: PromoteDiscoveredTestsDto) {
    const discovered = await this.prisma.discoveredTestCase.findMany({
      where: { id: { in: dto.discoveredTestIds } },
      include: {
        qaMappings: { where: { isActive: true } },
      },
    });
    if (discovered.length === 0) {
      throw new NotFoundException('No discovered tests found for promotion.');
    }

    const createdCases: Array<{ id: string; code: string; title: string }> = [];
    let reusedCount = 0;

    for (const item of discovered) {
      let qaCaseId: string | null = item.qaMappings[0]?.qaTestCaseId ?? null;

      if (!qaCaseId) {
        // Duplicate check by same repository + file + title
        const existingMatch = await this.prisma.qaTestCase.findFirst({
          where: {
            projectId: item.projectId,
            automatedFilePath: item.currentFilePath,
            title: item.currentTitle,
          },
          select: { id: true, code: true, title: true },
        });
        if (existingMatch) {
          qaCaseId = existingMatch.id;
          reusedCount += 1;
        }
      } else {
        reusedCount += 1;
      }

      if (!qaCaseId) {
        const count = await this.prisma.qaTestCase.count({
          where: { projectId: item.projectId },
        });
        const code = `TC-${String(count + 1).padStart(3, '0')}`;
        const created = await this.prisma.qaTestCase.create({
          data: {
            code,
            projectId: item.projectId,
            repositoryId: item.repositoryId,
            title: item.currentTitle,
            description:
              item.currentSuitePath.length > 0
                ? `Suite: ${item.currentSuitePath.join(' > ')} (${item.currentFilePath}:${item.currentLineNumber ?? 1})`
                : `Discovered automated test in ${item.currentFilePath}:${item.currentLineNumber ?? 1}`,
            expectedResult: `Automated ${item.framework} test passes cleanly.`,
            testType: item.testCategory,
            automationStatus: 'AUTOMATED',
            framework: item.framework,
            automatedFilePath: item.currentFilePath,
            branchName: item.lastSeenBranch,
            createdById: userId,
          },
          select: { id: true, code: true, title: true },
        });
        qaCaseId = created.id;
        createdCases.push(created);
      }

      await this.prisma.qaTestAutomationMapping.upsert({
        where: {
          qaTestCaseId_discoveredTestCaseId: {
            qaTestCaseId: qaCaseId,
            discoveredTestCaseId: item.id,
          },
        },
        update: {
          isActive: true,
          mappingType: dto.mappingType ?? 'PRIMARY',
        },
        create: {
          qaTestCaseId: qaCaseId,
          discoveredTestCaseId: item.id,
          mappingType: dto.mappingType ?? 'PRIMARY',
          isActive: true,
        },
      });

      if (dto.suiteId) {
        await this.prisma.qaSuiteCase.upsert({
          where: {
            suiteId_testCaseId: { suiteId: dto.suiteId, testCaseId: qaCaseId },
          },
          update: {},
          create: { suiteId: dto.suiteId, testCaseId: qaCaseId },
        });
      }
    }

    return {
      createdCount: createdCases.length,
      reusedCount,
      createdCases,
    };
  }

  async linkDiscoveredTest(dto: LinkDiscoveredTestDto) {
    const [qaCase, discovered] = await Promise.all([
      this.prisma.qaTestCase.findUnique({
        where: { id: dto.qaTestCaseId },
        select: { id: true },
      }),
      this.prisma.discoveredTestCase.findUnique({
        where: { id: dto.discoveredTestCaseId },
        select: { id: true },
      }),
    ]);
    if (!qaCase || !discovered) {
      throw new NotFoundException('QA test case or discovered test not found.');
    }

    return this.prisma.qaTestAutomationMapping.upsert({
      where: {
        qaTestCaseId_discoveredTestCaseId: {
          qaTestCaseId: dto.qaTestCaseId,
          discoveredTestCaseId: dto.discoveredTestCaseId,
        },
      },
      update: { isActive: true, mappingType: dto.mappingType },
      create: {
        qaTestCaseId: dto.qaTestCaseId,
        discoveredTestCaseId: dto.discoveredTestCaseId,
        mappingType: dto.mappingType,
        isActive: true,
      },
    });
  }

  async unlinkDiscoveredTest(mappingId: string) {
    const existing = await this.prisma.qaTestAutomationMapping.findUnique({
      where: { id: mappingId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Automation mapping not found.');
    }
    await this.prisma.qaTestAutomationMapping.delete({ where: { id: mappingId } });
    return { deleted: true };
  }
}
