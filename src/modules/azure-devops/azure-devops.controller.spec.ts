import { Test, TestingModule } from '@nestjs/testing';
import type { Response } from 'express';
import { AzureDevopsController } from './azure-devops.controller.js';
import { AzureDevopsService } from './azure-devops.service.js';

describe('AzureDevopsController', () => {
  let controller: AzureDevopsController;

  const mockAzureService = {
    listWorkspace: vi.fn(),
    createOAuthAuthorizeUrl: vi.fn(),
    handleOAuthCallback: vi.fn(),
    removeConnectedAccount: vi.fn(),
    discoverProjects: vi.fn(),
    connectAndSync: vi.fn(),
    removeConnection: vi.fn(),
  };

  const user = { id: 'u1' } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AzureDevopsController],
      providers: [{ provide: AzureDevopsService, useValue: mockAzureService }],
    }).compile();

    controller = module.get<AzureDevopsController>(AzureDevopsController);
  });

  it('lists Azure DevOps workspace for user', async () => {
    mockAzureService.listWorkspace.mockResolvedValue({ connections: [] });

    await expect(controller.listWorkspace(user)).resolves.toEqual({ connections: [] });
    expect(mockAzureService.listWorkspace).toHaveBeenCalledWith('u1');
  });

  it('delegates OAuth URL, callback redirect, and account removal', async () => {
    mockAzureService.createOAuthAuthorizeUrl.mockResolvedValue({ url: 'https://login.microsoftonline.com' });
    mockAzureService.handleOAuthCallback.mockResolvedValue('http://localhost:3000/projects?azure=ok');
    mockAzureService.removeConnectedAccount.mockResolvedValue({ removed: true });

    await controller.getOAuthUrl(user, '/projects');
    expect(mockAzureService.createOAuthAuthorizeUrl).toHaveBeenCalledWith('u1', '/projects');

    const res = { redirect: vi.fn() } as unknown as Response;
    await controller.oauthCallback('code1', 'state1', undefined, undefined, res);
    expect(res.redirect).toHaveBeenCalledWith('http://localhost:3000/projects?azure=ok');

    await controller.removeConnectedAccount(user, 'acc1');
    expect(mockAzureService.removeConnectedAccount).toHaveBeenCalledWith('u1', 'acc1');
  });

  it('delegates discoverProjects, connectAndSync, and removeConnection', async () => {
    mockAzureService.discoverProjects.mockResolvedValue({ projects: [] });
    mockAzureService.connectAndSync.mockResolvedValue({ syncedCount: 5 });
    mockAzureService.removeConnection.mockResolvedValue({ deleted: true });

    await controller.discoverProjects(user, { organization: 'MechlinTechno' } as never);
    await controller.connectAndSync(user, {
      projectId: 'p1',
      organization: 'MechlinTechno',
      azureProjectName: 'EngOps',
    } as never);
    await controller.removeConnection('conn1');

    expect(mockAzureService.discoverProjects).toHaveBeenCalledWith('u1', {
      organization: 'MechlinTechno',
    });
    expect(mockAzureService.connectAndSync).toHaveBeenCalledWith('u1', {
      projectId: 'p1',
      organization: 'MechlinTechno',
      azureProjectName: 'EngOps',
    });
    expect(mockAzureService.removeConnection).toHaveBeenCalledWith('conn1');
  });
});
