import { Test, TestingModule } from '@nestjs/testing';
import { DashboardService } from './dashboard.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('DashboardService', () => {
  let service: DashboardService;

  const mockPrisma = {
    project: { findMany: vi.fn() },
    repositoryConnection: { count: vi.fn() },
    gitHubWorkflowRun: { findMany: vi.fn() },
    azureWorkItem: { count: vi.fn() },
    release: { findMany: vi.fn() },
    document: { count: vi.fn() },
    projectRelease: { findMany: vi.fn() },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [DashboardService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get<DashboardService>(DashboardService);
  });

  it('aggregates workspace overview and computes roadmapProgress', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'p1', name: 'Hub' }]);
    mockPrisma.repositoryConnection.count.mockResolvedValue(2);
    mockPrisma.gitHubWorkflowRun.findMany.mockResolvedValue([{ id: 'run1' }]);
    mockPrisma.azureWorkItem.count.mockResolvedValue(15);
    mockPrisma.release.findMany.mockResolvedValue([
      { id: 'r1', status: 'COMPLETED', milestones: [{ id: 'ms1', status: 'COMPLETED' }] },
      {
        id: 'r2',
        status: 'IN_PROGRESS',
        milestones: [
          { id: 'ms2', status: 'PLANNED' },
          { id: 'ms3', status: 'COMPLETED' },
        ],
      },
    ]);
    mockPrisma.document.count.mockResolvedValue(6);
    mockPrisma.projectRelease.findMany.mockResolvedValue([]);

    const result = await service.getOverview();

    expect(result.activeRelease).toEqual({
      id: 'r2',
      status: 'IN_PROGRESS',
      milestones: [
        { id: 'ms2', status: 'PLANNED' },
        { id: 'ms3', status: 'COMPLETED' },
      ],
    });
    expect(result.completedMilestones).toBe(2);
    expect(result.totalMilestones).toBe(3);
    expect(result.roadmapProgress).toBe(67);
    expect(result.stats).toEqual({
      projectsCount: 1,
      repoCount: 2,
      runsCount: 1,
      workItemCount: 15,
      docCount: 6,
      projectReleasesCount: 0,
    });
  });

  it('returns 0 roadmapProgress when there are no milestones', async () => {
    mockPrisma.project.findMany.mockResolvedValue([]);
    mockPrisma.repositoryConnection.count.mockResolvedValue(0);
    mockPrisma.gitHubWorkflowRun.findMany.mockResolvedValue([]);
    mockPrisma.azureWorkItem.count.mockResolvedValue(0);
    mockPrisma.release.findMany.mockResolvedValue([]);
    mockPrisma.document.count.mockResolvedValue(0);
    mockPrisma.projectRelease.findMany.mockResolvedValue([]);

    const result = await service.getOverview();

    expect(result.activeRelease).toBeNull();
    expect(result.completedMilestones).toBe(0);
    expect(result.roadmapProgress).toBe(0);
  });
});
