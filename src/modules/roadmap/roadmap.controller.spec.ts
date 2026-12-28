import { Test, TestingModule } from '@nestjs/testing';
import { RoadmapController } from './roadmap.controller.js';
import { RoadmapService } from './roadmap.service.js';

describe('RoadmapController', () => {
  let controller: RoadmapController;

  const mockRoadmapService = {
    listWorkspace: vi.fn(),
    createRelease: vi.fn(),
    updateRelease: vi.fn(),
    removeRelease: vi.fn(),
    createMilestone: vi.fn(),
    updateMilestone: vi.fn(),
    updateMilestoneStatus: vi.fn(),
    removeMilestone: vi.fn(),
  };

  const user = { id: 'u1' } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [RoadmapController],
      providers: [{ provide: RoadmapService, useValue: mockRoadmapService }],
    }).compile();

    controller = module.get<RoadmapController>(RoadmapController);
  });

  it('lists roadmap releases and modules', async () => {
    const expected = { releases: [], allModules: [] };
    mockRoadmapService.listWorkspace.mockResolvedValue(expected);

    await expect(controller.listWorkspace()).resolves.toEqual(expected);
  });

  it('delegates release CRUD endpoints', async () => {
    const dto = { code: 'r1', name: 'Release 1', moduleIds: [] } as never;
    mockRoadmapService.createRelease.mockResolvedValue({ id: 'r1' });
    mockRoadmapService.updateRelease.mockResolvedValue({ id: 'r1' });
    mockRoadmapService.removeRelease.mockResolvedValue({ deleted: true });

    await controller.createRelease(user, dto);
    await controller.updateRelease(user, 'r1', dto);
    await controller.removeRelease(user, 'r1');

    expect(mockRoadmapService.createRelease).toHaveBeenCalledWith('u1', dto);
    expect(mockRoadmapService.updateRelease).toHaveBeenCalledWith('u1', 'r1', dto);
    expect(mockRoadmapService.removeRelease).toHaveBeenCalledWith('u1', 'r1');
  });

  it('delegates milestone CRUD and status endpoints', async () => {
    const dto = { releaseId: 'r1', title: 'Alpha', status: 'PLANNED' } as never;
    mockRoadmapService.createMilestone.mockResolvedValue({ id: 'ms1' });
    mockRoadmapService.updateMilestone.mockResolvedValue({ id: 'ms1' });
    mockRoadmapService.updateMilestoneStatus.mockResolvedValue({ id: 'ms1', status: 'COMPLETED' });
    mockRoadmapService.removeMilestone.mockResolvedValue({ deleted: true });

    await controller.createMilestone(user, dto);
    await controller.updateMilestone(user, 'ms1', dto);
    await controller.updateMilestoneStatus(user, 'ms1', { status: 'COMPLETED' } as never);
    await controller.removeMilestone(user, 'ms1');

    expect(mockRoadmapService.createMilestone).toHaveBeenCalledWith('u1', dto);
    expect(mockRoadmapService.updateMilestone).toHaveBeenCalledWith('u1', 'ms1', dto);
    expect(mockRoadmapService.updateMilestoneStatus).toHaveBeenCalledWith('u1', 'ms1', {
      status: 'COMPLETED',
    });
    expect(mockRoadmapService.removeMilestone).toHaveBeenCalledWith('u1', 'ms1');
  });
});
