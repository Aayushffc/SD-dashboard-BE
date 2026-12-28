import { Test, TestingModule } from '@nestjs/testing';
import type { Response } from 'express';
import { GithubController } from './github.controller.js';
import { GithubService } from './github.service.js';
import { RepoIntelligenceService } from './repo-intelligence.service.js';
import { RepoWorkspaceService } from './repo-workspace.service.js';

describe('GithubController', () => {
  let controller: GithubController;

  const mockGithubService = {
    listWorkspace: vi.fn(),
    createOAuthAuthorizeUrl: vi.fn(),
    handleOAuthCallback: vi.fn(),
    disconnectOAuth: vi.fn(),
    removeConnectedAccount: vi.fn(),
    savePatToken: vi.fn(),
    clearPatToken: vi.fn(),
    listAccessibleRepos: vi.fn(),
    connectAndSync: vi.fn(),
    resync: vi.fn(),
    getRepoDetails: vi.fn(),
    getRepoFileContent: vi.fn(),
    importRepoDocs: vi.fn(),
    dispatchWorkflow: vi.fn(),
    rerunWorkflowRun: vi.fn(),
    remove: vi.fn(),
    handleGitHubIntelligenceWebhook: vi.fn(),
    updateRepoSettings: vi.fn(),
    registerRepoWebhook: vi.fn(),
  };

  const mockRepoIntelligence = {
    indexRepository: vi.fn(),
    getRepositoryIntelligence: vi.fn(),
    searchProjectContext: vi.fn(),
  };

  const mockRepoWorkspace = {
    getFullWorkspace: vi.fn(),
    askCodebase: vi.fn(),
    analyzePullRequest: vi.fn(),
    getDocFileForEditing: vi.fn(),
    proposeDocPr: vi.fn(),
  };

  const user = { id: 'u1' } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [GithubController],
      providers: [
        { provide: GithubService, useValue: mockGithubService },
        { provide: RepoIntelligenceService, useValue: mockRepoIntelligence },
        { provide: RepoWorkspaceService, useValue: mockRepoWorkspace },
      ],
    }).compile();

    controller = module.get<GithubController>(GithubController);
  });

  it('delegates OAuth URL, callback redirect, and PAT/account actions', async () => {
    mockGithubService.createOAuthAuthorizeUrl.mockResolvedValue({ url: 'https://github.com/login/oauth' });
    mockGithubService.handleOAuthCallback.mockResolvedValue('http://localhost:3000/projects?github=ok');
    mockGithubService.savePatToken.mockResolvedValue({ connected: true });
    mockGithubService.clearPatToken.mockResolvedValue({ cleared: true });
    mockGithubService.disconnectOAuth.mockResolvedValue({ disconnected: true });
    mockGithubService.removeConnectedAccount.mockResolvedValue({ removed: true });

    await expect(controller.getOAuthUrl(user, '/projects')).resolves.toEqual({
      url: 'https://github.com/login/oauth',
    });

    const res = { redirect: vi.fn() } as unknown as Response;
    await controller.oauthCallback('code1', 'state1', undefined, res);
    expect(res.redirect).toHaveBeenCalledWith('http://localhost:3000/projects?github=ok');

    await controller.savePat(user, { token: 'ghp_123' } as never);
    await controller.clearPat(user);
    await controller.disconnectOAuth(user);
    await controller.removeConnectedAccount(user, 'acc1');

    expect(mockGithubService.savePatToken).toHaveBeenCalledWith('u1', 'ghp_123');
    expect(mockGithubService.clearPatToken).toHaveBeenCalledWith('u1');
    expect(mockGithubService.disconnectOAuth).toHaveBeenCalledWith('u1');
    expect(mockGithubService.removeConnectedAccount).toHaveBeenCalledWith('u1', 'acc1');
  });

  it('delegates repository connect, sync, details, docs import, workflow dispatch, and remove', async () => {
    mockGithubService.listWorkspace.mockResolvedValue({ repos: [] });
    mockGithubService.listAccessibleRepos.mockResolvedValue({ repos: [] });
    mockGithubService.connectAndSync.mockResolvedValue({ id: 'repo1' });
    mockGithubService.resync.mockResolvedValue({ id: 'repo1' });
    mockGithubService.getRepoDetails.mockResolvedValue({ id: 'repo1' });
    mockGithubService.getRepoFileContent.mockResolvedValue({ content: 'hello' });
    mockGithubService.importRepoDocs.mockResolvedValue({ imported: 2 });
    mockGithubService.dispatchWorkflow.mockResolvedValue({ dispatched: true });
    mockGithubService.rerunWorkflowRun.mockResolvedValue({ rerun: true });
    mockGithubService.remove.mockResolvedValue({ deleted: true });

    await controller.listWorkspace(user);
    await controller.listAvailableRepos(user);
    await controller.connectAndSync(user, { repo: 'org/app', projectId: 'p1' } as never);
    await controller.resync(user, 'repo1', { token: 'tok' } as never);
    await controller.getRepoDetails(user, 'repo1');
    await controller.getRepoFile(user, 'repo1', 'README.md');
    await controller.importDocs(user, 'repo1', { paths: ['README.md'] } as never);
    await controller.dispatchWorkflow(user, 'repo1', 'wf1', { ref: 'main' } as never);
    await controller.rerunWorkflowRun(user, 'repo1', 'run1');
    await controller.rerunFailedJobs(user, 'repo1', 'run1');
    await controller.remove('repo1');

    expect(mockGithubService.getRepoFileContent).toHaveBeenCalledWith('u1', 'repo1', 'README.md');
    expect(mockGithubService.rerunWorkflowRun).toHaveBeenCalledWith('u1', 'repo1', 'run1', false);
    expect(mockGithubService.rerunWorkflowRun).toHaveBeenCalledWith('u1', 'repo1', 'run1', true);
    expect(mockGithubService.remove).toHaveBeenCalledWith('repo1');
  });

  it('delegates 4-layer indexing, intelligence read, project search, and webhooks', async () => {
    mockRepoIntelligence.indexRepository.mockResolvedValue({ mode: 'full', filesProcessed: 12 });
    mockRepoIntelligence.getRepositoryIntelligence.mockResolvedValue({ summary: { totalFiles: 12 } });
    mockRepoIntelligence.searchProjectContext.mockResolvedValue([{ filePath: 'src/auth.ts' }]);
    mockGithubService.handleGitHubIntelligenceWebhook.mockResolvedValue({ processed: true });

    await controller.indexRepository(user, 'repo1', { mode: 'incremental', background: false });
    await controller.getRepositoryIntelligence(user, 'repo1');
    await controller.searchProjectContext('p1', 'auth', 'repo1,repo2', '5');
    await controller.handleIntelligenceWebhook('push', 'sha256=sig', { ref: 'refs/heads/main' });

    expect(mockRepoIntelligence.indexRepository).toHaveBeenCalledWith({
      repositoryId: 'repo1',
      userId: 'u1',
      mode: 'incremental',
    });
    expect(mockRepoIntelligence.getRepositoryIntelligence).toHaveBeenCalledWith('u1', 'repo1');
    expect(mockRepoIntelligence.searchProjectContext).toHaveBeenCalledWith({
      projectId: 'p1',
      query: 'auth',
      repositoryIds: ['repo1', 'repo2'],
      limit: 5,
    });
    expect(mockGithubService.handleGitHubIntelligenceWebhook).toHaveBeenCalledWith({
      event: 'push',
      signatureHeader: 'sha256=sig',
      payload: { ref: 'refs/heads/main' },
    });
  });

  it('delegates updateRepoSettings and registerRepoWebhook', async () => {
    mockGithubService.updateRepoSettings.mockResolvedValue({
      id: 'repo1',
      fullName: 'org/app',
      docSyncMode: 'RESTRICTED',
    });
    mockGithubService.registerRepoWebhook.mockResolvedValue({
      registered: true,
      webhookId: 42,
      webhookUrl: 'https://api.example.com/api/github/webhooks',
    });

    await expect(
      controller.updateRepoSettings(user, 'repo1', { docSyncMode: 'RESTRICTED' }),
    ).resolves.toEqual({
      id: 'repo1',
      fullName: 'org/app',
      docSyncMode: 'RESTRICTED',
    });
    await expect(
      controller.registerRepoWebhook(user, 'repo1', {
        webhookBaseUrl: 'https://api.example.com',
      }),
    ).resolves.toEqual({
      registered: true,
      webhookId: 42,
      webhookUrl: 'https://api.example.com/api/github/webhooks',
    });

    expect(mockGithubService.updateRepoSettings).toHaveBeenCalledWith(
      'repo1',
      user,
      'RESTRICTED',
    );
    expect(mockGithubService.registerRepoWebhook).toHaveBeenCalledWith(
      'u1',
      'repo1',
      'https://api.example.com',
    );
  });

  it('delegates dedicated repository workspace, codebase Q&A, PR analysis, and doc PR endpoints', async () => {
    mockRepoWorkspace.getFullWorkspace.mockResolvedValue({ repository: { id: 'repo1' } });
    mockRepoWorkspace.askCodebase.mockResolvedValue({ answer: 'Traces auth flow' });
    mockRepoWorkspace.analyzePullRequest.mockResolvedValue({ prNumber: 12, riskLevel: 'MEDIUM' });
    mockRepoWorkspace.getDocFileForEditing.mockResolvedValue({ filePath: 'README.md' });
    mockRepoWorkspace.proposeDocPr.mockResolvedValue({ mode: 'PR_BASED', prNumber: 99 });

    await controller.getRepositoryWorkspace(user, 'repo1');
    await controller.askCodebase('repo1', { question: 'How does auth work?' });
    await controller.analyzePullRequest(user, 'repo1', '12');
    await controller.getDocFileForEditing(user, 'repo1', 'README.md');
    await controller.proposeDocPr(user, 'repo1', {
      filePath: 'README.md',
      content: '# Updated',
    });

    expect(mockRepoWorkspace.getFullWorkspace).toHaveBeenCalledWith('u1', 'repo1');
    expect(mockRepoWorkspace.askCodebase).toHaveBeenCalledWith('repo1', 'How does auth work?');
    expect(mockRepoWorkspace.analyzePullRequest).toHaveBeenCalledWith('u1', 'repo1', 12);
    expect(mockRepoWorkspace.getDocFileForEditing).toHaveBeenCalledWith('u1', 'repo1', 'README.md');
    expect(mockRepoWorkspace.proposeDocPr).toHaveBeenCalledWith('u1', user, 'repo1', {
      filePath: 'README.md',
      content: '# Updated',
    });
  });
});
