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
    azureWorkItem: { findUnique: vi.fn(), findMany: vi.fn() },
    repositoryConnection: { findUnique: vi.fn() },
    repoTestProfile: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    repoIndexedFile: { findMany: vi.fn() },
    repoCommit: { findMany: vi.fn() },
    gitHubPullRequest: { findUnique: vi.fn() },
    gitHubWorkflowRun: { findFirst: vi.fn(), findMany: vi.fn() },
    qaTestRun: { create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    qaTestResult: { deleteMany: vi.fn(), createMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    projectRelease: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
    discoveredTestCase: { findUnique: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    discoveredTestCaseVersion: { findMany: vi.fn() },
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
    detectRepositoryTests: vi.fn(),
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

  it('throws NotFoundException when ingesting CI run for a missing repository', async () => {
    mockPrisma.repositoryConnection.findUnique.mockResolvedValue(null);

    await expect(
      service.ingestGithubWorkflowRun('u1', 'missing-repo', '99'),
    ).rejects.toThrow(NotFoundException);
  });

  it('generates fallback automated test gap suggestions when Groq key is unset', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      code: 'ENG',
      name: 'EngOps',
      description: null,
      techStack: ['NestJS'],
    });
    mockPrisma.repoIndexedFile.findMany.mockResolvedValue([{ path: 'src/auth.spec.ts' }]);
    mockPrisma.discoveredTestCase.count.mockResolvedValue(4);

    const result = await service.generateAiTestPlan({
      projectId: 'p1',
      prompt: 'Auth login flow',
    });

    expect(result.suggestions.length).toBe(2);
    expect(result.suggestions[0].codeSnippet).toContain('describe(');
    expect(result.discoveredCount).toBe(4);
  });

  it('rejects creating an Azure DevOps bug from a failed result when no Azure board is connected', async () => {
    mockPrisma.qaTestResult.findUnique.mockResolvedValue({
      id: 'res1',
      testTitle: 'logs in cleanly',
      testFilePath: 'src/auth.spec.ts',
      errorMessage: 'Expected 200 got 500',
      aiFailureAnalysis: 'Null token config',
      suspectedFiles: ['src/auth.service.ts'],
      stackTrace: null,
      run: {
        id: 'run1',
        name: 'CI #1',
        branch: 'main',
        githubRunUrl: 'https://github.com/org/app/actions/runs/1',
        project: { id: 'p1', azureConnection: null, repositories: [] },
        repository: null,
      },
    });

    await expect(
      service.createTrackerIssueFromResult('u1', 'res1', { target: 'AZURE_DEVOPS' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('lists branch-aware discovered tests with latest CI execution status', async () => {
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
          testResults: [{ status: 'PASSED', durationMs: 14, executedAt: new Date() }],
        },
      },
    ]);

    const listed = await service.listDiscoveredTests({ projectId: 'p1', branch: 'main' });
    expect(listed.tests).toHaveLength(1);
    expect(listed.tests[0].suitePath).toEqual(['AuthService', 'validateUser']);
    expect(listed.tests[0].latestResult?.status).toBe('PASSED');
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

  it('delegates explicit repository test detection to RepoIntelligenceService', async () => {
    mockRepoIntelligence.detectRepositoryTests.mockResolvedValueOnce({
      repositoryId: 'r1',
      fullName: 'org/app',
      branch: 'main',
      testFilesCount: 3,
      discoveredCount: 11,
      frameworks: ['Vitest'],
      packageManager: 'npm',
    });

    const res = await service.detectRepositoryTests('u1', 'r1');
    expect(res.discoveredCount).toBe(11);
    expect(mockRepoIntelligence.detectRepositoryTests).toHaveBeenCalledWith('u1', 'r1');
  });
});
