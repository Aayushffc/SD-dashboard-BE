import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import { AzureDevopsService } from '../azure-devops/azure-devops.service.js';
import { GithubService } from '../github/github.service.js';
import { RepoIntelligenceService } from '../github/repo-intelligence.service.js';
import { QaService } from './qa.service.js';

describe('QaService', () => {
  let service: QaService;

  const mockPrisma = {
    project: { findUnique: vi.fn(), findMany: vi.fn() },
    platformModule: { findUnique: vi.fn(), findMany: vi.fn() },
    azureWorkItem: { findUnique: vi.fn(), findMany: vi.fn() },
    repositoryConnection: { findUnique: vi.fn() },
    repoTestProfile: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    repoIndexedFile: { findMany: vi.fn() },
    repoCommit: { findMany: vi.fn() },
    gitHubPullRequest: { findUnique: vi.fn() },
    gitHubWorkflowRun: { findFirst: vi.fn() },
    qaTestSuite: { count: vi.fn(), create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn() },
    qaSuiteCase: { deleteMany: vi.fn(), createMany: vi.fn() },
    qaTestCase: { count: vi.fn(), create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
    qaTestRun: { create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    qaTestResult: { deleteMany: vi.fn(), createMany: vi.fn() },
    qaDefect: { count: vi.fn(), create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    projectRelease: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    discoveredTestCase: { findUnique: vi.fn(), findMany: vi.fn() },
    discoveredTestCaseVersion: { findMany: vi.fn() },
    qaTestAutomationMapping: { findUnique: vi.fn(), upsert: vi.fn(), delete: vi.fn() },
  };

  const mockConfigService = {
    get: vi.fn().mockReturnValue(''),
  };

  const mockGithubService = {
    dispatchWorkflow: vi.fn(),
    resync: vi.fn(),
    fetchGitHubApi: vi.fn(),
  };

  const mockRepoIntelligence = {
    searchProjectContext: vi.fn().mockResolvedValue([]),
  };

  const mockAzureDevopsService = {
    createWorkItemsFromAiTickets: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        QaService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: GithubService, useValue: mockGithubService },
        { provide: RepoIntelligenceService, useValue: mockRepoIntelligence },
        { provide: AzureDevopsService, useValue: mockAzureDevopsService },
      ],
    }).compile();

    service = module.get<QaService>(QaService);
  });

  it('throws NotFoundException when updating a missing repository test profile', async () => {
    mockPrisma.repoTestProfile.findUnique.mockResolvedValue(null);

    await expect(
      service.updateTestProfile('missing-repo', { isVerified: true }),
    ).rejects.toThrow(NotFoundException);
  });

  it('generates fallback AI test cases when Groq key is unset', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      code: 'ENG',
      name: 'EngOps',
      description: null,
      techStack: 'NestJS',
    });
    mockPrisma.repoIndexedFile.findMany.mockResolvedValue([{ path: 'src/auth.spec.ts' }]);
    mockPrisma.qaTestCase.count.mockResolvedValue(0);
    mockPrisma.qaTestCase.create.mockImplementation(async ({ data }: { data: { code: string; title: string } }) => ({
      id: data.code,
      ...data,
    }));

    const result = await service.generateAiTestPlan('u1', {
      projectId: 'p1',
      prompt: 'Auth login flow',
    });

    expect(result.createdCount).toBe(2);
    expect(mockPrisma.qaTestCase.create).toHaveBeenCalledTimes(2);
  });

  it('records manual QA runs, updates test case lastStatus, and adds failure diagnosis', async () => {
    mockPrisma.repoCommit.findMany.mockResolvedValue([]);
    mockPrisma.qaTestRun.create.mockResolvedValue({
      id: 'run1',
      status: 'FAILED',
      passedCount: 1,
      failedCount: 1,
    });
    mockPrisma.qaTestCase.updateMany.mockResolvedValue({ count: 1 });

    const run = await service.recordManualRun('u1', {
      projectId: 'p1',
      scopeType: 'SUITE',
      results: [
        { testCaseId: 'tc1', status: 'PASSED', evidenceUrls: [] },
        {
          testCaseId: 'tc2',
          status: 'FAILED',
          errorMessage: 'Expected 200 got 403 at src/auth/auth.controller.ts',
          evidenceUrls: [],
        },
      ],
    });

    expect(run.status).toBe('FAILED');
    expect(mockPrisma.qaTestRun.create).toHaveBeenCalled();
    expect(mockPrisma.qaTestCase.updateMany).toHaveBeenCalledTimes(2);
  });

  it('rejects pushing defect to Azure DevOps when no Azure board is connected', async () => {
    mockPrisma.qaDefect.findUnique.mockResolvedValue({
      id: 'def1',
      code: 'DEF-001',
      title: 'Broken auth',
      description: 'Returns 500',
      severity: 'HIGH',
      project: { id: 'p1', azureConnection: null, repositories: [] },
      repository: null,
    });

    await expect(
      service.pushDefectToTracker('u1', 'def1', { target: 'AZURE_DEVOPS' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('lists branch-aware discovered tests and promotes without duplicating existing mappings', async () => {
    mockPrisma.discoveredTestCaseVersion.findMany.mockResolvedValueOnce([
      {
        id: 'ver1',
        title: 'should validate user',
        suitePath: ['AuthService', 'validateUser'],
        fullTitle: 'AuthService > validateUser > should validate user',
        filePath: 'src/auth.spec.ts',
        lineNumber: 12,
        endLine: 18,
        framework: 'Vitest',
        testCategory: 'UNIT',
        modifier: 'NORMAL',
        branch: 'main',
        commitSha: 'abc1234',
        discoveredAt: new Date(),
        discoveredTestCase: {
          id: 'dt1',
          externalKey: 'key1',
          projectId: 'p1',
          repositoryId: 'r1',
          frameworkConfidence: 'EXPLICIT',
          isParameterized: false,
          repository: { id: 'r1', fullName: 'org/repo', defaultBranch: 'main' },
          qaMappings: [],
        },
      },
    ]);

    const listed = await service.listDiscoveredTests({ projectId: 'p1', branch: 'main' });
    expect(listed.tests).toHaveLength(1);
    expect(listed.tests[0].suitePath).toEqual(['AuthService', 'validateUser']);

    mockPrisma.discoveredTestCase.findMany.mockResolvedValueOnce([
      {
        id: 'dt1',
        projectId: 'p1',
        repositoryId: 'r1',
        currentTitle: 'should validate user',
        currentFilePath: 'src/auth.spec.ts',
        currentSuitePath: ['AuthService', 'validateUser'],
        currentLineNumber: 12,
        framework: 'Vitest',
        testCategory: 'UNIT',
        lastSeenBranch: 'main',
        qaMappings: [],
      },
    ]);
    mockPrisma.qaTestCase.findFirst.mockResolvedValueOnce(null);
    mockPrisma.qaTestCase.count.mockResolvedValueOnce(0);
    mockPrisma.qaTestCase.create.mockResolvedValueOnce({
      id: 'tc-new',
      code: 'TC-001',
      title: 'should validate user',
    });
    mockPrisma.qaTestAutomationMapping.upsert.mockResolvedValueOnce({ id: 'map1' });

    const promoted = await service.promoteDiscoveredTests('u1', {
      discoveredTestIds: ['dt1'],
    });
    expect(promoted.createdCount).toBe(1);
    expect(mockPrisma.qaTestAutomationMapping.upsert).toHaveBeenCalledTimes(1);
  });

  it('ingests GitHub workflow jobs and returns structured run status', async () => {
    mockPrisma.repositoryConnection.findUnique.mockResolvedValueOnce({
      id: 'r1',
      owner: 'org',
      repo: 'app',
      fullName: 'org/app',
      defaultBranch: 'main',
      projectId: 'p1',
    });
    mockPrisma.gitHubWorkflowRun.findFirst.mockResolvedValueOnce({
      githubRunId: '99',
      name: 'CI Unit Tests',
      branch: 'main',
      commitSha: 'deadbeef',
      status: 'completed',
      conclusion: 'success',
      htmlUrl: 'https://github.com/org/app/actions/runs/99',
      runNumber: 12,
    });
    mockGithubService.fetchGitHubApi
      .mockResolvedValueOnce({ response: { ok: false } })
      .mockResolvedValueOnce({
        response: {
          ok: true,
          json: async () => ({
            jobs: [
              {
                id: 101,
                name: 'unit-tests',
                status: 'completed',
                conclusion: 'success',
                started_at: '2026-12-29T10:00:00Z',
                completed_at: '2026-12-29T10:00:15Z',
                html_url: 'https://github.com/org/app/actions/runs/99/job/101',
                steps: [{ number: 1, name: 'Run Vitest', status: 'completed', conclusion: 'success' }],
              },
            ],
          }),
        },
      })
      .mockResolvedValueOnce({
        response: { ok: true, json: async () => ({ artifacts: [] }) },
      })
      .mockResolvedValueOnce({
        response: {
          ok: true,
          text: async () => 'Test Files  5 passed (5)',
        },
      });
    mockPrisma.qaTestRun.findFirst.mockResolvedValueOnce(null);
    mockPrisma.qaTestRun.create.mockResolvedValueOnce({ id: 'qarun1' });
    mockPrisma.qaTestRun.findUnique.mockResolvedValueOnce({
      id: 'qarun1',
      status: 'PASSED',
      executionStatus: 'completed',
      reportProcessingStatus: 'NO_ARTIFACTS',
      results: [],
    });

    const ingested = await service.ingestGithubWorkflowRun('u1', 'r1', '99');
    expect(ingested?.status).toBe('PASSED');
    expect(mockPrisma.qaTestRun.create).toHaveBeenCalled();
  });
});
