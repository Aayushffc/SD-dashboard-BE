import { Test, TestingModule } from '@nestjs/testing';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

describe('DashboardController', () => {
  let controller: DashboardController;

  const mockDashboardService = {
    getOverview: vi.fn(),
    getActivityLogs: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [{ provide: DashboardService, useValue: mockDashboardService }],
    }).compile();

    controller = module.get<DashboardController>(DashboardController);
  });

  it('returns the dashboard overview from DashboardService', async () => {
    const overview = { projects: [], workflowRuns: [], recentProjectReleases: [] };
    mockDashboardService.getOverview.mockResolvedValue(overview);

    const result = await controller.getOverview();

    expect(mockDashboardService.getOverview).toHaveBeenCalledTimes(1);
    expect(result).toEqual(overview);
  });

  it('delegates admin activity logs lookup to DashboardService', async () => {
    mockDashboardService.getActivityLogs.mockResolvedValue({ activities: [{ id: 'a1' }] });
    await expect(controller.getActivityLogs()).resolves.toEqual({
      activities: [{ id: 'a1' }],
    });
  });
});
