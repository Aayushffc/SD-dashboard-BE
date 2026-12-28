import { Test, TestingModule } from '@nestjs/testing';
import { DashboardController } from './dashboard.controller.js';
import { DashboardService } from './dashboard.service.js';

describe('DashboardController', () => {
  let controller: DashboardController;

  const mockDashboardService = {
    getOverview: vi.fn(),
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
    const overview = { activeRelease: { id: 'r1', code: 'R1' }, roadmapProgress: 50 };
    mockDashboardService.getOverview.mockResolvedValue(overview);

    const result = await controller.getOverview();

    expect(mockDashboardService.getOverview).toHaveBeenCalledTimes(1);
    expect(result).toEqual(overview);
  });
});
