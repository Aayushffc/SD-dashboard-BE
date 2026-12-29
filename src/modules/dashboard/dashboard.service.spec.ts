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
    document: { count: vi.fn() },
    projectRelease: { findMany: vi.fn() },
    activityLog: { findMany: vi.fn() },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [DashboardService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get<DashboardService>(DashboardService);
  });

  it('aggregates workspace overview', async () => {
    mockPrisma.project.findMany.mockResolvedValue([{ id: 'p1', name: 'Hub' }]);
    mockPrisma.repositoryConnection.count.mockResolvedValue(2);
    mockPrisma.gitHubWorkflowRun.findMany.mockResolvedValue([{ id: 'run1' }]);
    mockPrisma.azureWorkItem.count.mockResolvedValue(15);
    mockPrisma.document.count.mockResolvedValue(6);
    mockPrisma.projectRelease.findMany.mockResolvedValue([]);
    mockPrisma.activityLog.findMany.mockResolvedValue([{ id: 'act1', action: 'DELIVERY_SENT' }]);

    const result = await service.getOverview();

    expect(result.stats).toEqual({
      projectsCount: 1,
      repoCount: 2,
      runsCount: 1,
      workItemCount: 15,
      docCount: 6,
      projectReleasesCount: 0,
    });
    expect(result.recentActivity).toHaveLength(1);
  });

  it('handles an empty dashboard', async () => {
    mockPrisma.project.findMany.mockResolvedValue([]);
    mockPrisma.repositoryConnection.count.mockResolvedValue(0);
    mockPrisma.gitHubWorkflowRun.findMany.mockResolvedValue([]);
    mockPrisma.azureWorkItem.count.mockResolvedValue(0);
    mockPrisma.document.count.mockResolvedValue(0);
    mockPrisma.projectRelease.findMany.mockResolvedValue([]);
    mockPrisma.activityLog.findMany.mockResolvedValue([]);

    const result = await service.getOverview();
    expect(result.recentActivity).toEqual([]);
  });
});
