import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { ProjectsService } from './projects.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { GithubService } from '../github/github.service.js';

describe('ProjectsService', () => {
  let service: ProjectsService;

  const mockActivityLog = {
    deleteMany: vi.fn(),
  };

  const mockProject = {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  };

  const mockPrisma = {
    project: mockProject,
    activityLog: mockActivityLog,
    user: {
      findMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({
        project: mockProject,
        activityLog: mockActivityLog,
      }),
    ),
  };

  const mockGithubService = {
    removeGitHubWebhook: vi.fn().mockResolvedValue(undefined),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: GithubService, useValue: mockGithubService },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  it('throws NotFoundException when project is not found by id', async () => {
    mockPrisma.project.findUnique.mockResolvedValue(null);
    mockPrisma.user.findMany.mockResolvedValue([]);

    await expect(service.getProjectById('missing')).rejects.toThrow(NotFoundException);
  });

  it('throws ConflictException when creating a duplicate project code', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({ id: 'existing' });

    await expect(
      service.create('u1', {
        name: 'EngOps',
        code: 'engops',
      } as never),
    ).rejects.toThrow(ConflictException);
  });

  it('uppercases project code on create', async () => {
    mockPrisma.project.findUnique.mockResolvedValue(null);
    mockPrisma.project.create.mockResolvedValue({ id: 'p1', code: 'ENGOPS', name: 'EngOps' });

    const result = await service.create('u1', {
      name: 'EngOps',
      code: 'engops',
      status: 'ACTIVE',
    } as never);

    expect(mockPrisma.project.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          code: 'ENGOPS',
          ownerId: 'u1',
        }),
      }),
    );
    expect(result).toEqual({ id: 'p1', code: 'ENGOPS', name: 'EngOps' });
  });

  it('throws NotFoundException when updating or deleting a missing project', async () => {
    mockPrisma.project.findUnique.mockResolvedValue(null);

    await expect(service.update('missing', { name: 'New' } as never)).rejects.toThrow(
      NotFoundException,
    );
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
  });

  it('deletes an existing project, cleans activity logs, and unregisters GitHub webhooks', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      ownerId: 'u1',
      repositories: [
        { id: 'r1', fullName: 'org/web', githubWebhookId: '9001' },
      ],
    });
    mockPrisma.activityLog.deleteMany.mockResolvedValue({ count: 2 });
    mockPrisma.project.delete.mockResolvedValue({ id: 'p1' });

    const result = await service.remove('p1', 'u-acting');

    expect(mockGithubService.removeGitHubWebhook).toHaveBeenCalledWith({
      userId: 'u-acting',
      fullName: 'org/web',
      webhookId: '9001',
    });
    expect(mockPrisma.activityLog.deleteMany).toHaveBeenCalledWith({
      where: { entityType: 'PROJECT', entityId: 'p1' },
    });
    expect(mockPrisma.project.delete).toHaveBeenCalledWith({ where: { id: 'p1' } });
    expect(result).toEqual({ deleted: true });
  });
});
