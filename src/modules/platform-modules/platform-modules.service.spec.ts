import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { PlatformModulesService } from './platform-modules.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('PlatformModulesService', () => {
  let service: PlatformModulesService;

  const mockPrisma = {
    platformModule: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    user: { findMany: vi.fn() },
    release: { findMany: vi.fn() },
    activityLog: { create: vi.fn() },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [PlatformModulesService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get<PlatformModulesService>(PlatformModulesService);
  });

  it('lists modules, active users, and releases for the workspace', async () => {
    mockPrisma.platformModule.findMany.mockResolvedValue([{ id: 'm1', code: 'MOD-A' }]);
    mockPrisma.user.findMany.mockResolvedValue([{ id: 'u1', name: 'Admin' }]);
    mockPrisma.release.findMany.mockResolvedValue([{ id: 'r1', code: 'R1' }]);

    const result = await service.listWorkspace();

    expect(result).toEqual({
      modules: [{ id: 'm1', code: 'MOD-A' }],
      users: [{ id: 'u1', name: 'Admin' }],
      releases: [{ id: 'r1', code: 'R1' }],
    });
  });

  it('throws NotFoundException when getDetail cannot find id or slug', async () => {
    mockPrisma.platformModule.findFirst.mockResolvedValue(null);
    mockPrisma.user.findMany.mockResolvedValue([]);
    mockPrisma.release.findMany.mockResolvedValue([]);

    await expect(service.getDetail('unknown-module')).rejects.toThrow(NotFoundException);
  });

  it('creates a platform module with uppercased code, unique slug, and activity log', async () => {
    mockPrisma.platformModule.findUnique.mockResolvedValue(null);
    mockPrisma.platformModule.count.mockResolvedValue(2);
    mockPrisma.platformModule.create.mockResolvedValue({
      id: 'm3',
      code: 'MOD-C',
      name: 'AI Workspace',
      slug: 'ai-workspace',
    });
    mockPrisma.activityLog.create.mockResolvedValue({});

    const result = await service.create('u1', {
      code: 'mod-c',
      name: 'AI Workspace',
      shortDescription: 'AI ops',
      description: 'Full AI ops module',
      purpose: 'Automate engineering',
      status: 'IN_PROGRESS',
      priority: 'HIGH',
      progress: 35,
    } as never);

    expect(mockPrisma.platformModule.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          code: 'MOD-C',
          slug: 'ai-workspace',
          sortOrder: 3,
        }),
      }),
    );
    expect(mockPrisma.activityLog.create).toHaveBeenCalled();
    expect(result.id).toBe('m3');
  });

  it('throws NotFoundException on updateQuickFields when module does not exist', async () => {
    mockPrisma.platformModule.findUnique.mockResolvedValue(null);

    await expect(
      service.updateQuickFields('u1', 'missing', { progress: 50 } as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('updates technical fields and logs activity', async () => {
    mockPrisma.platformModule.findUnique.mockResolvedValue({
      id: 'm1',
      code: 'MOD-A',
      name: 'Scheduler',
    });
    mockPrisma.platformModule.update.mockResolvedValue({
      id: 'm1',
      code: 'MOD-A',
      name: 'Scheduler',
    });
    mockPrisma.activityLog.create.mockResolvedValue({});

    const result = await service.updateTechnical('u1', 'm1', {
      architectureNotes: 'Cron + SMTP',
    } as never);

    expect(mockPrisma.platformModule.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'm1' },
        data: expect.objectContaining({ architectureNotes: 'Cron + SMTP' }),
      }),
    );
    expect(result.id).toBe('m1');
  });
});
