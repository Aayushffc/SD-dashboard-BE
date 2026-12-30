import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AzureDevopsService } from './azure-devops.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('AzureDevopsService', () => {
  let service: AzureDevopsService;

  const mockPrisma = {
    account: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    project: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    azureDevOpsConnection: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    azureWorkItem: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      upsert: vi.fn(),
      count: vi.fn(),
      deleteMany: vi.fn(),
    },
    document: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  const mockJwtService = {
    signAsync: vi.fn(),
    verifyAsync: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AzureDevopsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: JwtService, useValue: mockJwtService },
      ],
    }).compile();

    service = module.get<AzureDevopsService>(AzureDevopsService);
  });

  it('throws BadRequestException from createOAuthAuthorizeUrl when Azure OAuth env vars are missing', async () => {
    mockConfigService.get.mockReturnValue('');

    await expect(service.createOAuthAuthorizeUrl('u1', '/projects')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('builds a signed Microsoft Entra authorize URL when configured', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      const cfg: Record<string, string> = {
        'integrations.azureClientId': 'client-123',
        'integrations.azureClientSecret': 'secret-123',
        'integrations.azureTenantId': 'tenant-123',
        'integrations.azureOAuthRedirectUri': 'http://localhost:4000/api/azure-devops/oauth/callback',
        frontendUrl: 'http://localhost:3000',
        'auth.jwtSecret': 'jwt-sec',
      };
      return cfg[key];
    });
    mockJwtService.signAsync.mockResolvedValue('signed-state');

    const result = await service.createOAuthAuthorizeUrl('u1', '/projects');

    expect(result.url).toContain('https://login.microsoftonline.com/tenant-123/oauth2/v2.0/authorize');
    expect(result.url).toContain('state=signed-state');
  });

  it('validates composite account identifier when removing a connected Azure account', async () => {
    await expect(service.removeConnectedAccount('u1', 'invalid')).rejects.toThrow(
      BadRequestException,
    );

    mockPrisma.account.deleteMany.mockResolvedValue({ count: 1 });
    await expect(
      service.removeConnectedAccount('u1', 'azure-oauth::oid-1'),
    ).resolves.toEqual({ removed: true });
    expect(mockPrisma.account.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1', provider: 'azure-oauth', providerAccountId: 'oid-1' },
    });
  });

  it('saves Azure connection without syncing work items when no PAT or OAuth token exists', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      code: 'ENG',
      name: 'EngOps',
    });
    mockPrisma.azureDevOpsConnection.findUnique.mockResolvedValue({
      organization: 'OldOrg',
      azureProject: 'OldProj',
    });
    mockPrisma.azureWorkItem.deleteMany.mockResolvedValue({ count: 3 });
    mockPrisma.azureDevOpsConnection.upsert.mockResolvedValue({});
    mockPrisma.account.findMany.mockResolvedValue([]);
    mockConfigService.get.mockReturnValue('');

    const result = await service.connectAndSync('u1', {
      projectId: 'p1',
      organization: 'MechlinTechno',
      azureProject: 'EngOps',
    });

    expect(mockPrisma.azureWorkItem.deleteMany).toHaveBeenCalledWith({
      where: { projectId: 'p1' },
    });
    expect(result.syncedCount).toBe(0);
    expect(result.message).toContain('Connection saved.');
  });

  it('deletes work items, brief docs, and connection atomically on removeConnection', async () => {
    mockPrisma.azureDevOpsConnection.findUnique.mockResolvedValueOnce(null);
    await expect(service.removeConnection('missing')).rejects.toThrow(NotFoundException);

    mockPrisma.azureDevOpsConnection.findUnique.mockResolvedValueOnce({
      id: 'conn1',
      projectId: 'p1',
      organization: 'MechlinTechno',
      azureProject: 'EngOps',
    });
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: unknown) => Promise<number>) =>
      cb({
        azureWorkItem: { deleteMany: vi.fn().mockResolvedValue({ count: 4 }) },
        document: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
        azureDevOpsConnection: { delete: vi.fn().mockResolvedValue({}) },
      }),
    );

    const result = await service.removeConnection('conn1');
    expect(result).toEqual({ deleted: true, deletedWorkItems: 4 });
  });

  it('creates parent Azure work items before children and links hierarchy', async () => {
    mockPrisma.azureDevOpsConnection.findUnique.mockResolvedValue({
      id: 'az1',
      projectId: 'p1',
      organization: 'MechlinTechno',
      azureProject: 'EngOps',
    });
    mockPrisma.account.findMany.mockResolvedValue([]);
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'integrations.azureDevOpsPat') return 'pat-123';
      return '';
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // 1. workitemtypes discovery
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            value: [
              {
                name: 'Feature',
                fields: [
                  { referenceName: 'System.Description' },
                  { referenceName: 'Microsoft.VSTS.Common.Priority' },
                ],
              },
              {
                name: 'Task',
                fields: [
                  { referenceName: 'System.Description' },
                  { referenceName: 'Microsoft.VSTS.Common.Priority' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      // 2. parent Feature created first (even though child appeared first in array)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 501,
            url: 'https://dev.azure.com/MechlinTechno/_apis/wit/workItems/501',
            fields: { 'System.WorkItemType': 'Feature', 'System.State': 'New', 'System.Title': 'Auth Feature' },
            _links: { html: { href: 'https://dev.azure.com/MechlinTechno/EngOps/_workitems/edit/501' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      // 3. child Task created second with parent link
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 502,
            url: 'https://dev.azure.com/MechlinTechno/_apis/wit/workItems/502',
            fields: { 'System.WorkItemType': 'Task', 'System.State': 'New', 'System.Title': 'Auth API' },
            _links: { html: { href: 'https://dev.azure.com/MechlinTechno/EngOps/_workitems/edit/502' } },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );

    mockPrisma.azureWorkItem.upsert.mockResolvedValue({});
    mockPrisma.azureWorkItem.count.mockResolvedValue(2);
    mockPrisma.azureDevOpsConnection.update.mockResolvedValue({});

    const res = await service.createWorkItemsFromAiTickets('u1', {
      azureConnectionId: 'az1',
      tickets: [
        {
          ref: 'TASK-1',
          parentRef: 'FEAT-1',
          workItemType: 'Task',
          layer: 'BE',
          title: 'Auth API',
          tags: 'BE; backend; auth',
        },
        {
          ref: 'FEAT-1',
          parentRef: '',
          workItemType: 'Feature',
          layer: 'General',
          title: 'Auth Feature',
          tags: 'feature',
        },
      ],
    });

    expect(res.createdCount).toBe(2);
    expect(res.createdItems[0].externalId).toBe(501);
    expect(res.createdItems[1]).toMatchObject({
      ref: 'TASK-1',
      externalId: 502,
      parentExternalId: 501,
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const taskPatchBody = JSON.parse(
      (fetchSpy.mock.calls[2][1] as RequestInit).body as string,
    ) as Array<{ path: string }>;
    expect(taskPatchBody.some((op) => op.path === '/fields/System.Tags')).toBe(false);
    fetchSpy.mockRestore();
  });

  it('uses backend env PAT when authSource is env-pat even if OAuth accounts exist', async () => {
    mockPrisma.account.findMany.mockResolvedValue([
      {
        provider: 'azure-devops-oauth',
        providerAccountId: 'oid-1',
        access_token: 'oauth-token-123',
        refresh_token: null,
        expires_at: null,
      },
    ]);
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'integrations.azureDevOpsPat') return 'env-pat-secret';
      return '';
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          value: [{ id: 'proj-1', name: 'EngOps' }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const res = await service.discoverProjects('u1', {
      organization: 'MechlinTechno',
      authSource: 'env-pat',
    });

    expect(res.projects).toHaveLength(1);
    expect(mockPrisma.account.findMany).not.toHaveBeenCalled();
    const expectedAuth = `Basic ${Buffer.from(':env-pat-secret').toString('base64')}`;
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://dev.azure.com/MechlinTechno/_apis/projects?api-version=7.1&$top=100',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: expectedAuth }),
      }),
    );
    fetchSpy.mockRestore();
  });

  it('returns cached fields cleanly in getWorkItemDetail when Azure returns an error', async () => {
    mockPrisma.azureWorkItem.findUnique.mockResolvedValue({
      id: 'wi-1',
      externalId: 404,
      title: 'Fix login redirect',
      workItemType: 'Bug',
      state: 'Active',
      assignedTo: 'Alex',
      priority: 1,
      url: 'https://dev.azure.com/org/proj/_workitems/edit/404',
      projectId: 'p1',
      project: {
        id: 'p1',
        code: 'ENG',
        name: 'EngOps',
        azureConnection: null,
      },
    });

    const detail = await service.getWorkItemDetail('u1', 'wi-1');
    expect(detail).toMatchObject({
      id: 'wi-1',
      externalId: 404,
      title: 'Fix login redirect',
      liveSynced: false,
      liveError: 'No Azure DevOps connection found for this project.',
    });
  });
});
