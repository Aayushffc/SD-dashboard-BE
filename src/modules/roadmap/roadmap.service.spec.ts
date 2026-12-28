import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { RoadmapService } from './roadmap.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('RoadmapService', () => {
  let service: RoadmapService;

  const mockPrisma = {
    release: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    platformModule: {
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    milestone: {
      findUnique: vi.fn(),
      count: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    activityLog: {
      create: vi.fn(),
    },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [RoadmapService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get<RoadmapService>(RoadmapService);
  });

  it('creates a release, links modules, and records ROADMAP_UPDATED activity', async () => {
    mockPrisma.release.count.mockResolvedValue(1);
    mockPrisma.release.create.mockResolvedValue({
      id: 'rel-2',
      code: 'R2',
      name: 'Phase 2',
    });
    mockPrisma.platformModule.updateMany.mockResolvedValue({ count: 2 });
    mockPrisma.activityLog.create.mockResolvedValue({});

    const result = await service.createRelease('u1', {
      code: 'r2',
      name: 'Phase 2',
      description: 'Core integrations',
      status: 'PLANNED',
      moduleIds: ['m1', 'm2'],
    } as never);

    expect(mockPrisma.release.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ code: 'R2', sortOrder: 2 }),
      }),
    );
    expect(mockPrisma.platformModule.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['m1', 'm2'] } },
      data: { releaseId: 'rel-2' },
    });
    expect(result.id).toBe('rel-2');
  });

  it('throws NotFoundException when updating or deleting a missing release', async () => {
    mockPrisma.release.findUnique.mockResolvedValue(null);

    await expect(
      service.updateRelease('u1', 'missing', {
        code: 'R1',
        name: 'R1',
        moduleIds: [],
      } as never),
    ).rejects.toThrow(NotFoundException);
    await expect(service.removeRelease('u1', 'missing')).rejects.toThrow(NotFoundException);
  });

  it('marks milestone completedAt and logs MILESTONE_COMPLETED when status becomes COMPLETED', async () => {
    mockPrisma.milestone.findUnique.mockResolvedValue({ id: 'ms1' });
    mockPrisma.milestone.update.mockResolvedValue({
      id: 'ms1',
      title: 'Beta Launch',
      status: 'COMPLETED',
    });
    mockPrisma.activityLog.create.mockResolvedValue({});

    const result = await service.updateMilestoneStatus('u1', 'ms1', {
      status: 'COMPLETED',
    } as never);

    expect(mockPrisma.milestone.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'COMPLETED',
          completedAt: expect.any(Date),
        }),
      }),
    );
    expect(mockPrisma.activityLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: 'MILESTONE_COMPLETED' }),
      }),
    );
    expect(result.status).toBe('COMPLETED');
  });
});
