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
    repoTestProfile: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    repoIndexedFile: { findMany: vi.fn() },
    repoCommit: { findMany: vi.fn() },
    gitHubPullRequest: { findUnique: vi.fn() },
    gitHubWorkflowRun: { findFirst: vi.fn() },
    qaTestSuite: { count: vi.fn(), create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn() },
    qaSuiteCase: { deleteMany: vi.fn(), createMany: vi.fn() },
    qaTestCase: { count: vi.fn(), create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), delete: vi.fn() },
    qaTestRun: { create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    qaDefect: { count: vi.fn(), create: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    projectRelease: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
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
});
