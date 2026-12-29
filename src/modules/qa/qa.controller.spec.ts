import { Test, TestingModule } from '@nestjs/testing';
import { QaController } from './qa.controller.js';
import { QaService } from './qa.service.js';

describe('QaController', () => {
  let controller: QaController;

  const mockQaService = {
    getWorkspace: vi.fn(),
    listDiscoveredTests: vi.fn(),
    updateTestProfile: vi.fn(),
    generateAiTestPlan: vi.fn(),
    triggerCiTestRun: vi.fn(),
    syncCiTestRun: vi.fn(),
    syncRepoCiRuns: vi.fn(),
    detectRepositoryTests: vi.fn(),
    getGithubWorkflowRunResults: vi.fn(),
    ingestGithubWorkflowRun: vi.fn(),
    createTrackerIssueFromResult: vi.fn(),
    updateReleaseQaSignOff: vi.fn(),
  };

  const user = { id: 'u1', permissions: ['qa:write', 'qa:approve'] } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [QaController],
      providers: [{ provide: QaService, useValue: mockQaService }],
    }).compile();

    controller = module.get<QaController>(QaController);
  });

  it('delegates workspace, test profile, discovered tests, and AI gap analyzer endpoints', async () => {
    mockQaService.getWorkspace.mockResolvedValue({ metrics: { totalCiRuns: 0 } });
    mockQaService.listDiscoveredTests.mockResolvedValue({ tests: [] });
    mockQaService.updateTestProfile.mockResolvedValue({ id: 'prof1', isVerified: true });
    mockQaService.generateAiTestPlan.mockResolvedValue({ suggestions: [] });

    await controller.getWorkspace('p1');
    await expect(controller.listDiscoveredTests('p1', 'r1', 'main')).resolves.toEqual({ tests: [] });
    await controller.updateTestProfile('repo1', { isVerified: true } as never);
    await controller.generateAiTestPlan({ projectId: 'p1' } as never);

    expect(mockQaService.getWorkspace).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(mockQaService.updateTestProfile).toHaveBeenCalledWith('repo1', { isVerified: true });
    expect(mockQaService.generateAiTestPlan).toHaveBeenCalledWith({ projectId: 'p1' });
  });

  it('delegates CI runs, repo CI sync, tracker issue creation, and release sign-off', async () => {
    mockQaService.triggerCiTestRun.mockResolvedValue({ id: 'r2' });
    mockQaService.syncCiTestRun.mockResolvedValue({ id: 'r2', status: 'PASSED' });
    mockQaService.syncRepoCiRuns.mockResolvedValue({ syncedCount: 2, runs: [] });
    mockQaService.detectRepositoryTests.mockResolvedValue({ discoveredCount: 6 });
    mockQaService.createTrackerIssueFromResult.mockResolvedValue({ id: 'res1', externalIssueLabel: 'GH#7' });
    mockQaService.updateReleaseQaSignOff.mockResolvedValue({ id: 'rel1', qaSignOffStatus: 'PASSED' });

    await controller.triggerCiTestRun(user, { projectId: 'p1', repositoryId: 'repo1' } as never);
    await controller.syncCiTestRun(user, 'r2');
    await controller.syncRepoCiRuns(user, 'repo1');
    await controller.detectRepositoryTests(user, 'repo1');
    await controller.createIssueFromResult(user, 'res1', { target: 'GITHUB' });
    await controller.updateReleaseQaSignOff('rel1', { qaSignOffStatus: 'PASSED' });

    expect(mockQaService.syncRepoCiRuns).toHaveBeenCalledWith('u1', 'repo1');
    expect(mockQaService.detectRepositoryTests).toHaveBeenCalledWith('u1', 'repo1');
    expect(mockQaService.createTrackerIssueFromResult).toHaveBeenCalledWith('u1', 'res1', {
      target: 'GITHUB',
    });
    expect(mockQaService.updateReleaseQaSignOff).toHaveBeenCalledWith('rel1', {
      qaSignOffStatus: 'PASSED',
    });
  });

  it('delegates GitHub CI run results inspection and ingestion', async () => {
    mockQaService.getGithubWorkflowRunResults.mockResolvedValue({ ingested: false, run: {} });
    mockQaService.ingestGithubWorkflowRun.mockResolvedValue({ id: 'run1', status: 'PASSED' });

    await controller.getGithubRunResults(user, 'r1', '99');
    await controller.ingestGithubRunResults(user, 'r1', '99');

    expect(mockQaService.getGithubWorkflowRunResults).toHaveBeenCalledWith('u1', 'r1', '99');
    expect(mockQaService.ingestGithubWorkflowRun).toHaveBeenCalledWith('u1', 'r1', '99');
  });
});
