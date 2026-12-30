import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { GithubService } from './github.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('GithubService', () => {
  let service: GithubService;

  const mockPrisma = {
    account: {
      findMany: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
    repositoryConnection: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    gitHubWorkflowRun: {
      findMany: vi.fn(),
    },
    gitHubPullRequest: {
      findMany: vi.fn(),
    },
    project: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
    },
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
        GithubService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: JwtService, useValue: mockJwtService },
      ],
    }).compile();

    service = module.get<GithubService>(GithubService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects invalid GitHub repo format in connectAndSync', async () => {
    await expect(
      service.connectAndSync('u1', { repoInput: 'not-valid', projectId: 'p1' } as never),
    ).rejects.toThrow(BadRequestException);
  });

  it('disconnects OAuth and clears PAT accounts for the current user', async () => {
    mockPrisma.account.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.disconnectOAuth('u1')).resolves.toEqual({ disconnected: true });
    await expect(service.clearPatToken('u1')).resolves.toEqual({ cleared: true });
    expect(mockPrisma.account.deleteMany).toHaveBeenCalledTimes(2);
  });

  it('validates and saves a GitHub PAT token when /user returns ok', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ id: 99, login: 'octocat' }), {
        status: 200,
        headers: { 'x-oauth-scopes': 'repo' },
      }),
    );
    mockPrisma.account.upsert.mockResolvedValue({});

    const result = await service.savePatToken('u1', 'ghp_valid');

    expect(result).toEqual({ saved: true, githubUsername: 'octocat' });
    expect(mockPrisma.account.upsert).toHaveBeenCalled();
  });

  it('throws BadRequestException when GitHub rejects a PAT token', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('Bad credentials', { status: 401 }));

    await expect(service.savePatToken('u1', 'ghp_bad')).rejects.toThrow(BadRequestException);
  });

  it('validates connected account identifier and throws NotFoundException when absent', async () => {
    await expect(service.removeConnectedAccount('u1', 'malformed-id')).rejects.toThrow(
      BadRequestException,
    );
    await expect(service.removeConnectedAccount('u1', 'gitlab::123')).rejects.toThrow(
      BadRequestException,
    );

    mockPrisma.account.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.removeConnectedAccount('u1', 'github-pat::99')).rejects.toThrow(
      NotFoundException,
    );

    mockPrisma.account.deleteMany.mockResolvedValue({ count: 1 });
    await expect(service.removeConnectedAccount('u1', 'github-pat::99')).resolves.toEqual({
      removed: true,
    });
  });

  it('throws NotFoundException when removing a missing repository connection', async () => {
    mockPrisma.repositoryConnection.findUnique.mockResolvedValue(null);

    await expect(service.remove('missing-repo')).rejects.toThrow(NotFoundException);
  });

  it('enforces settings:manage permission when enabling or modifying RESTRICTED docSyncMode', async () => {
    mockPrisma.repositoryConnection.findUnique.mockResolvedValue({
      id: 'repo1',
      fullName: 'org/app',
      docSyncMode: 'READ_ONLY',
    });

    await expect(
      service.updateRepoSettings(
        'repo1',
        { id: 'u1', permissions: ['integration:write'] } as never,
        'RESTRICTED',
      ),
    ).rejects.toThrow(ForbiddenException);

    mockPrisma.repositoryConnection.update.mockResolvedValue({
      id: 'repo1',
      fullName: 'org/app',
      docSyncMode: 'RESTRICTED',
    });

    await expect(
      service.updateRepoSettings(
        'repo1',
        { id: 'u1', permissions: ['integration:write', 'settings:manage'] } as never,
        'RESTRICTED',
      ),
    ).resolves.toEqual({
      id: 'repo1',
      fullName: 'org/app',
      docSyncMode: 'RESTRICTED',
    });
  });

  it('rejects localhost webhookBaseUrl in registerRepoWebhook', async () => {
    mockPrisma.repositoryConnection.findUnique.mockResolvedValue({
      id: 'repo1',
      fullName: 'org/app',
      docSyncMode: 'READ_ONLY',
    });

    await expect(
      service.registerRepoWebhook('u1', 'repo1', 'http://localhost:4000'),
    ).rejects.toThrow(BadRequestException);
  });

  it('lists accessible repos across multiple connected GitHub OAuth accounts with account tags', async () => {
    mockPrisma.account.findMany
      .mockResolvedValueOnce([
        {
          provider: 'github-oauth',
          providerAccountId: 'u1-200',
          session_state: 'second-user',
          access_token: 'tok-2',
        },
        {
          provider: 'github-oauth',
          providerAccountId: 'u1-100',
          session_state: 'first-user',
          access_token: 'tok-1',
        },
      ])
      .mockResolvedValueOnce([]);

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization ?? '';
      if (auth.includes('tok-2')) {
        return new Response(
          JSON.stringify([
            {
              id: 2,
              full_name: 'second-org/api',
              name: 'api',
              description: null,
              private: true,
              default_branch: 'main',
              html_url: 'https://github.com/second-org/api',
              owner: { login: 'second-org' },
            },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([
          {
            id: 1,
            full_name: 'first-org/web',
            name: 'web',
            description: null,
            private: false,
            default_branch: 'main',
            html_url: 'https://github.com/first-org/web',
            owner: { login: 'first-org' },
          },
        ]),
        { status: 200 },
      );
    });

    const repos = await service.listAccessibleRepos('u1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(repos).toHaveLength(2);
    expect(repos.map((r) => `${r.fullName}@${r.accountUsername}`)).toEqual([
      'second-org/api@second-user',
      'first-org/web@first-user',
    ]);
  });
});
