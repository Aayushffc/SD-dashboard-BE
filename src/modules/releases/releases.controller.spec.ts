import { Test, TestingModule } from '@nestjs/testing';
import { ReleasesController } from './releases.controller.js';
import { ReleasesService } from './releases.service.js';

describe('ReleasesController', () => {
  let controller: ReleasesController;

  const mockReleasesService = {
    getWorkspace: vi.fn(),
    searchChangelog: vi.fn(),
    createTemplate: vi.fn(),
    updateTemplate: vi.fn(),
    deleteTemplate: vi.fn(),
    getRepositoryRefs: vi.fn(),
    getLatestMergedPr: vi.fn(),
    getGitHubReleases: vi.fn(),
    syncGitHubReleasesToDashboard: vi.fn(),
    updateRepositoryAutomation: vi.fn(),
    createReleaseFromPrOrBranch: vi.fn(),
    handleGitHubWebhook: vi.fn(),
    getReleaseById: vi.fn(),
    createRelease: vi.fn(),
    updateRelease: vi.fn(),
    deleteRelease: vi.fn(),
    collectChanges: vi.fn(),
    addManualChange: vi.fn(),
    updateChange: vi.fn(),
    deleteChange: vi.fn(),
    generateNotes: vi.fn(),
    updateNote: vi.fn(),
    submitForReview: vi.fn(),
    decideApproval: vi.fn(),
    publishRelease: vi.fn(),
    retryPublication: vi.fn(),
  };

  const user = { id: 'u1', email: 'a@b.com', permissions: [] } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ReleasesController],
      providers: [{ provide: ReleasesService, useValue: mockReleasesService }],
    }).compile();

    controller = module.get<ReleasesController>(ReleasesController);
  });

  it('delegates workspace, changelog, templates, and repository ref queries', async () => {
    mockReleasesService.getWorkspace.mockResolvedValue({ releases: [] });
    mockReleasesService.searchChangelog.mockResolvedValue({ items: [] });
    mockReleasesService.createTemplate.mockResolvedValue({ id: 'tpl1' });
    mockReleasesService.updateTemplate.mockResolvedValue({ id: 'tpl1' });
    mockReleasesService.deleteTemplate.mockResolvedValue({ deleted: true });
    mockReleasesService.getRepositoryRefs.mockResolvedValue({ branches: ['main'] });

    await controller.getWorkspace('p1', 'DRAFT', 'v1');
    await controller.searchChangelog('notes', 'p1', 'PRODUCTION');
    await controller.createTemplate({ name: 'Standard' } as never, user);
    await controller.updateTemplate('tpl1', { name: 'Standard v2' } as never);
    await controller.deleteTemplate('tpl1');
    await controller.getRepositoryRefs('repo1', user);

    expect(mockReleasesService.getWorkspace).toHaveBeenCalledWith({
      projectId: 'p1',
      status: 'DRAFT',
      search: 'v1',
    });
    expect(mockReleasesService.searchChangelog).toHaveBeenCalledWith({
      query: 'notes',
      projectId: 'p1',
      environment: 'PRODUCTION',
    });
    expect(mockReleasesService.getRepositoryRefs).toHaveBeenCalledWith('u1', 'repo1');
  });

  it('parses prNumber on getLatestMergedPr and forwards GitHub webhook events', async () => {
    mockReleasesService.getLatestMergedPr.mockResolvedValue({ prNumber: 42 });
    mockReleasesService.handleGitHubWebhook.mockResolvedValue({ processed: true });

    await controller.getLatestMergedPr('repo1', user, 'main', '42');
    expect(mockReleasesService.getLatestMergedPr).toHaveBeenCalledWith('u1', 'repo1', 'main', 42, 1);

    await controller.getLatestMergedPr('repo1', user, 'main', 'not-a-number');
    expect(mockReleasesService.getLatestMergedPr).toHaveBeenCalledWith(
      'u1',
      'repo1',
      'main',
      undefined,
      1,
    );

    await controller.handleGitHubWebhook('', 'sha256=abc', { ref: 'refs/heads/main' });
    expect(mockReleasesService.handleGitHubWebhook).toHaveBeenCalledWith({
      event: 'push',
      signatureHeader: 'sha256=abc',
      payload: { ref: 'refs/heads/main' },
    });
  });

  it('delegates release lifecycle, change collection, notes, approval, and publish endpoints', async () => {
    mockReleasesService.createRelease.mockResolvedValue({ id: 'rel1' });
    mockReleasesService.updateRelease.mockResolvedValue({ id: 'rel1' });
    mockReleasesService.deleteRelease.mockResolvedValue({ deleted: true });
    mockReleasesService.collectChanges.mockResolvedValue({ added: 3 });
    mockReleasesService.addManualChange.mockResolvedValue({ id: 'chg1' });
    mockReleasesService.updateChange.mockResolvedValue({ id: 'chg1' });
    mockReleasesService.deleteChange.mockResolvedValue({ deleted: true });
    mockReleasesService.generateNotes.mockResolvedValue({ id: 'note1' });
    mockReleasesService.updateNote.mockResolvedValue({ id: 'note1' });
    mockReleasesService.submitForReview.mockResolvedValue({ status: 'IN_REVIEW' });
    mockReleasesService.decideApproval.mockResolvedValue({ status: 'APPROVED' });
    mockReleasesService.publishRelease.mockResolvedValue({ status: 'PUBLISHED' });
    mockReleasesService.retryPublication.mockResolvedValue({ status: 'PUBLISHED' });

    await controller.createRelease({ version: '1.0.0' } as never, user);
    await controller.updateRelease('rel1', { title: 'v1.0.0' } as never, user);
    await controller.deleteRelease('rel1');
    await controller.collectChanges('rel1', {} as never, user);
    await controller.addManualChange('rel1', { title: 'Fix' } as never, user);
    await controller.updateChange('rel1', 'chg1', { category: 'BUG_FIX' } as never);
    await controller.deleteChange('rel1', 'chg1');
    await controller.generateNotes('rel1', {} as never, user);
    await controller.updateNote('rel1', 'note1', { markdown: '# Notes' } as never, user);
    await controller.submitForReview('rel1', user);
    await controller.decideApproval('rel1', { decision: 'APPROVED' } as never, user);
    await controller.publishRelease('rel1', { targets: ['INTERNAL_DASHBOARD'] } as never, user);
    await controller.retryPublication('rel1', 'pub1', user);

    expect(mockReleasesService.publishRelease).toHaveBeenCalledWith(
      'rel1',
      { targets: ['INTERNAL_DASHBOARD'] },
      'u1',
    );
    expect(mockReleasesService.retryPublication).toHaveBeenCalledWith('rel1', 'pub1', 'u1');

    mockReleasesService.getGitHubReleases.mockResolvedValue({ releases: [], hasMore: false });
    mockReleasesService.syncGitHubReleasesToDashboard.mockResolvedValue({
      repositoryId: 'repo1',
      fullName: 'org/repo',
      syncedCount: 2,
    });

    await controller.getGitHubReleases('repo1', user, '2');
    await controller.syncGitHubReleases('repo1', user);

    expect(mockReleasesService.getGitHubReleases).toHaveBeenCalledWith('u1', 'repo1', 2);
    expect(mockReleasesService.syncGitHubReleasesToDashboard).toHaveBeenCalledWith('u1', 'repo1');
  });
});
