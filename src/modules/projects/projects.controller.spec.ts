import { Test, TestingModule } from '@nestjs/testing';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

describe('ProjectsController', () => {
  let controller: ProjectsController;

  const mockProjectsService = {
    listWorkspace: vi.fn(),
    getProjectById: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProjectsController],
      providers: [{ provide: ProjectsService, useValue: mockProjectsService }],
    }).compile();

    controller = module.get<ProjectsController>(ProjectsController);
  });

  it('lists workspace projects', async () => {
    const expected = { projects: [{ id: 'p1', code: 'ENG' }], counts: { total: 1 } };
    mockProjectsService.listWorkspace.mockResolvedValue(expected);

    const result = await controller.listWorkspace();

    expect(mockProjectsService.listWorkspace).toHaveBeenCalledTimes(1);
    expect(result).toEqual(expected);
  });

  it('gets a project by id', async () => {
    const expected = { id: 'p1', name: 'Platform' };
    mockProjectsService.getProjectById.mockResolvedValue(expected);

    const result = await controller.getProject('p1');

    expect(mockProjectsService.getProjectById).toHaveBeenCalledWith('p1');
    expect(result).toEqual(expected);
  });

  it('creates a project for the authenticated user', async () => {
    const dto = { name: 'Platform', code: 'plat', status: 'ACTIVE' as const };
    mockProjectsService.create.mockResolvedValue({ id: 'p1', code: 'PLAT' });

    const result = await controller.create({ id: 'u1' } as never, dto as never);

    expect(mockProjectsService.create).toHaveBeenCalledWith('u1', dto);
    expect(result).toEqual({ id: 'p1', code: 'PLAT' });
  });

  it('updates and removes a project', async () => {
    mockProjectsService.update.mockResolvedValue({ id: 'p1', name: 'Updated' });
    mockProjectsService.remove.mockResolvedValue({ deleted: true, id: 'p1' });

    await expect(controller.update('p1', { name: 'Updated' } as never)).resolves.toEqual({
      id: 'p1',
      name: 'Updated',
    });
    await expect(controller.remove('p1')).resolves.toEqual({ deleted: true, id: 'p1' });
  });
});
