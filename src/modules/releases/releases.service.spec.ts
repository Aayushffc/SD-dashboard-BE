import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ReleasesService } from './releases.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GithubService } from '../github/github.service.js';
import { SchedulerService } from '../scheduler/scheduler.service.js';

describe('ReleasesService', () => {
  let service: ReleasesService;

  const mockPrisma = {
    project: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    projectRelease: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    projectReleaseApproval: {
      create: vi.fn(),
    },
    projectReleaseNote: {
      update: vi.fn(),
    },
    releaseTemplate: {
      findMany: vi.fn(),
    },
    repositoryConnection: {
      findMany: vi.fn(),
    },
    deliveryDestination: {
      findMany: vi.fn(),
    },
    releaseActivityLog: {
      create: vi.fn(),
    },
  };

  const mockConfigService = { get: vi.fn() };
  const mockGithubService = {};
  const mockSchedulerService = {};

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ReleasesService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
        { provide: GithubService, useValue: mockGithubService },
        { provide: SchedulerService, useValue: mockSchedulerService },
      ],
    }).compile();

    service = module.get<ReleasesService>(ReleasesService);
  });

  it('throws NotFoundException when creating a release for a missing project', async () => {
    mockPrisma.project.findUnique.mockResolvedValue(null);

    await expect(
      service.createRelease(
        {
          projectId: 'missing',
          name: 'v1.0.0',
          version: '1.0.0',
          releaseType: 'MINOR',
          environment: 'PRODUCTION',
        } as never,
        'u1',
      ),
    ).rejects.toThrow(NotFoundException);
  });

  it('throws BadRequestException when release version and environment already exist for project', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      name: 'EngOps',
      repositories: [],
    });
    mockPrisma.projectRelease.findUnique.mockResolvedValue({ id: 'rel-existing' });

    await expect(
      service.createRelease(
        {
          projectId: 'p1',
          name: 'v1.0.0',
          version: '1.0.0',
          releaseType: 'MINOR',
          environment: 'PRODUCTION',
        } as never,
        'u1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('creates a release in DRAFT status and logs RELEASE_CREATED', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      name: 'EngOps',
      repositories: [{ id: 'repo1', defaultBranch: 'main' }],
    });
    mockPrisma.projectRelease.findUnique
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'rel1', version: '1.0.0', status: 'DRAFT' });
    mockPrisma.projectRelease.create.mockResolvedValue({
      id: 'rel1',
      name: 'v1.0.0',
      version: '1.0.0',
      status: 'DRAFT',
    });
    mockPrisma.releaseActivityLog.create.mockResolvedValue({});

    const result = await service.createRelease(
      {
        projectId: 'p1',
        name: 'v1.0.0',
        version: '1.0.0',
        releaseType: 'MINOR',
        environment: 'PRODUCTION',
      } as never,
      'u1',
    );

    expect(mockPrisma.projectRelease.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          repositoryId: 'repo1',
          sourceBranch: 'main',
          status: 'DRAFT',
        }),
      }),
    );
    expect(result.id).toBe('rel1');
  });

  it('requires generated release notes before submitting for review', async () => {
    mockPrisma.projectRelease.findUnique.mockResolvedValue({ id: 'rel1', notes: [] });

    await expect(service.submitForReview('rel1', 'u1')).rejects.toThrow(BadRequestException);
  });

  it('approves release notes and updates release status to APPROVED', async () => {
    mockPrisma.projectRelease.findUnique
      .mockResolvedValueOnce({
        id: 'rel1',
        notes: [{ id: 'n1', audience: 'INTERNAL', versionNumber: 1 }],
      })
      .mockResolvedValueOnce({ id: 'rel1', status: 'APPROVED' });
    mockPrisma.projectReleaseApproval.create.mockResolvedValue({});
    mockPrisma.projectReleaseNote.update.mockResolvedValue({});
    mockPrisma.projectRelease.update.mockResolvedValue({});
    mockPrisma.releaseActivityLog.create.mockResolvedValue({});

    const result = await service.decideApproval(
      'rel1',
      { decision: 'APPROVED', comment: 'Looks good' } as never,
      'u1',
    );

    expect(mockPrisma.projectReleaseNote.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'n1' },
        data: { isApproved: true, approvedVersion: 1 },
      }),
    );
    expect(result.status).toBe('APPROVED');
  });

  it('deletes an existing release or throws NotFoundException when missing', async () => {
    mockPrisma.projectRelease.findUnique.mockResolvedValueOnce(null);
    await expect(service.deleteRelease('missing')).rejects.toThrow(NotFoundException);

    mockPrisma.projectRelease.findUnique.mockResolvedValueOnce({ id: 'rel1' });
    mockPrisma.projectRelease.delete.mockResolvedValue({ id: 'rel1' });
    await expect(service.deleteRelease('rel1')).resolves.toEqual({ deleted: true, id: 'rel1' });
  });
});
