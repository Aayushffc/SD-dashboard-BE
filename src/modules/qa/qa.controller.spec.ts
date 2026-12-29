import { Test, TestingModule } from '@nestjs/testing';
import { QaController } from './qa.controller.js';
import { QaService } from './qa.service.js';

describe('QaController', () => {
  let controller: QaController;

  const mockQaService = {
    getWorkspace: vi.fn(),
    listDiscoveredTests: vi.fn(),
    promoteDiscoveredTests: vi.fn(),
    linkDiscoveredTest: vi.fn(),
    unlinkDiscoveredTest: vi.fn(),
    updateTestProfile: vi.fn(),
    createSuite: vi.fn(),
    updateSuite: vi.fn(),
    deleteSuite: vi.fn(),
    createTestCase: vi.fn(),
    updateTestCase: vi.fn(),
    deleteTestCase: vi.fn(),
    generateAiTestPlan: vi.fn(),
    recordManualRun: vi.fn(),
    triggerCiTestRun: vi.fn(),
    syncCiTestRun: vi.fn(),
    getGithubWorkflowRunResults: vi.fn(),
    ingestGithubWorkflowRun: vi.fn(),
    createDefect: vi.fn(),
    updateDefect: vi.fn(),
    pushDefectToTracker: vi.fn(),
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

  it('delegates workspace, profile, suite, case, and AI planning endpoints', async () => {
    mockQaService.getWorkspace.mockResolvedValue({ metrics: { totalCases: 0 } });
    mockQaService.updateTestProfile.mockResolvedValue({ id: 'prof1', isVerified: true });
    mockQaService.createSuite.mockResolvedValue({ id: 's1' });
    mockQaService.updateSuite.mockResolvedValue({ id: 's1' });
    mockQaService.deleteSuite.mockResolvedValue({ deleted: true });
    mockQaService.createTestCase.mockResolvedValue({ id: 'c1' });
    mockQaService.updateTestCase.mockResolvedValue({ id: 'c1' });
    mockQaService.deleteTestCase.mockResolvedValue({ deleted: true });
    mockQaService.generateAiTestPlan.mockResolvedValue({ createdCount: 2 });

    await controller.getWorkspace('p1');
    await controller.updateTestProfile('repo1', { isVerified: true } as never);
    await controller.createSuite(user, { projectId: 'p1', name: 'Auth Suite' } as never);
    await controller.updateSuite('s1', { name: 'Auth Regression' } as never);
    await controller.deleteSuite('s1');
    await controller.createTestCase(user, { projectId: 'p1', title: 'Login test' } as never);
    await controller.updateTestCase('c1', { title: 'Updated login test' } as never);
    await controller.deleteTestCase('c1');
    await controller.generateAiTestPlan(user, { projectId: 'p1' } as never);

    expect(mockQaService.getWorkspace).toHaveBeenCalledWith({ projectId: 'p1' });
    expect(mockQaService.updateTestProfile).toHaveBeenCalledWith('repo1', { isVerified: true });
    expect(mockQaService.createSuite).toHaveBeenCalledWith('u1', {
      projectId: 'p1',
      name: 'Auth Suite',
    });
    expect(mockQaService.generateAiTestPlan).toHaveBeenCalledWith('u1', { projectId: 'p1' });
  });

  it('delegates manual runs, CI runs, defects, tracker pushes, and release sign-off', async () => {
    mockQaService.recordManualRun.mockResolvedValue({ id: 'r1' });
    mockQaService.triggerCiTestRun.mockResolvedValue({ id: 'r2' });
    mockQaService.syncCiTestRun.mockResolvedValue({ id: 'r2', status: 'PASSED' });
    mockQaService.createDefect.mockResolvedValue({ id: 'd1' });
    mockQaService.updateDefect.mockResolvedValue({ id: 'd1' });
    mockQaService.pushDefectToTracker.mockResolvedValue({ id: 'd1', githubIssueNumber: 7 });
    mockQaService.updateReleaseQaSignOff.mockResolvedValue({ id: 'rel1', qaSignOffStatus: 'PASSED' });

    await controller.recordManualRun(user, { projectId: 'p1', results: [] } as never);
    await controller.triggerCiTestRun(user, { projectId: 'p1', repositoryId: 'repo1' } as never);
    await controller.syncCiTestRun(user, 'r2');
    await controller.createDefect(user, { projectId: 'p1', title: '500 on login' } as never);
    await controller.updateDefect('d1', { status: 'RESOLVED' } as never);
    await controller.pushDefectToTracker(user, 'd1', { target: 'GITHUB' });
    await controller.updateReleaseQaSignOff('rel1', { qaSignOffStatus: 'PASSED' });

    expect(mockQaService.recordManualRun).toHaveBeenCalledWith('u1', {
      projectId: 'p1',
      results: [],
    });
    expect(mockQaService.pushDefectToTracker).toHaveBeenCalledWith('u1', 'd1', {
      target: 'GITHUB',
    });
    expect(mockQaService.updateReleaseQaSignOff).toHaveBeenCalledWith('rel1', {
      qaSignOffStatus: 'PASSED',
    });
  });

  it('delegates discovered test listing, promotion, and automation mapping', async () => {
    mockQaService.listDiscoveredTests.mockResolvedValue({ tests: [] });
    mockQaService.promoteDiscoveredTests.mockResolvedValue({ createdCount: 1 });
    mockQaService.linkDiscoveredTest.mockResolvedValue({ id: 'm1' });
    mockQaService.unlinkDiscoveredTest.mockResolvedValue({ deleted: true });

    await expect(controller.listDiscoveredTests('p1', 'r1', 'main')).resolves.toEqual({ tests: [] });
    await controller.promoteDiscoveredTests(user, { discoveredTestIds: ['dt1'] });
    await controller.linkDiscoveredTest({ qaTestCaseId: 'tc1', discoveredTestCaseId: 'dt1', mappingType: 'PRIMARY' });
    await controller.unlinkDiscoveredTest('m1');

    expect(mockQaService.promoteDiscoveredTests).toHaveBeenCalledWith('u1', {
      discoveredTestIds: ['dt1'],
    });
    expect(mockQaService.unlinkDiscoveredTest).toHaveBeenCalledWith('m1');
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
