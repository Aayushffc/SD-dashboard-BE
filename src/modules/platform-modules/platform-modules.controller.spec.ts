import { Test, TestingModule } from '@nestjs/testing';
import { PlatformModulesController } from './platform-modules.controller.js';
import { PlatformModulesService } from './platform-modules.service.js';

describe('PlatformModulesController', () => {
  let controller: PlatformModulesController;

  const mockService = {
    listWorkspace: vi.fn(),
    getDetail: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateQuickFields: vi.fn(),
    updateTechnical: vi.fn(),
    updateFunctionalities: vi.fn(),
    remove: vi.fn(),
    createSubmodule: vi.fn(),
    updateSubmodule: vi.fn(),
    removeSubmodule: vi.fn(),
    createScopedRequirement: vi.fn(),
    createScopedTask: vi.fn(),
    createScopedDecision: vi.fn(),
  };

  const user = { id: 'u1', email: 'a@b.com', permissions: [] } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [PlatformModulesController],
      providers: [{ provide: PlatformModulesService, useValue: mockService }],
    }).compile();

    controller = module.get<PlatformModulesController>(PlatformModulesController);
  });

  it('delegates listWorkspace and getDetail', async () => {
    mockService.listWorkspace.mockResolvedValue({ modules: [], users: [], releases: [] });
    mockService.getDetail.mockResolvedValue({ module: { id: 'm1' } });

    await expect(controller.listWorkspace()).resolves.toEqual({
      modules: [],
      users: [],
      releases: [],
    });
    await expect(controller.getDetail('m1')).resolves.toEqual({ module: { id: 'm1' } });
  });

  it('delegates create, update, quick fields, technical, functionalities, and remove', async () => {
    const dto = { code: 'mod-a', name: 'Workflow' } as never;
    mockService.create.mockResolvedValue({ id: 'm1' });
    mockService.update.mockResolvedValue({ id: 'm1' });
    mockService.updateQuickFields.mockResolvedValue({ id: 'm1' });
    mockService.updateTechnical.mockResolvedValue({ id: 'm1' });
    mockService.updateFunctionalities.mockResolvedValue({ id: 'm1' });
    mockService.remove.mockResolvedValue({ deleted: true });

    await controller.create(user, dto);
    await controller.update(user, 'm1', dto);
    await controller.updateQuickFields(user, 'm1', { progress: 40 } as never);
    await controller.updateTechnical(user, 'm1', { architectureNotes: 'Notes' } as never);
    await controller.updateFunctionalities(user, 'm1', { items: ['Item 1'] } as never);
    await controller.remove(user, 'm1');

    expect(mockService.create).toHaveBeenCalledWith('u1', dto);
    expect(mockService.update).toHaveBeenCalledWith('u1', 'm1', dto);
    expect(mockService.updateQuickFields).toHaveBeenCalledWith('u1', 'm1', { progress: 40 });
    expect(mockService.updateTechnical).toHaveBeenCalledWith('u1', 'm1', {
      architectureNotes: 'Notes',
    });
    expect(mockService.updateFunctionalities).toHaveBeenCalledWith('u1', 'm1', {
      items: ['Item 1'],
    });
    expect(mockService.remove).toHaveBeenCalledWith('u1', 'm1');
  });

  it('delegates submodule and scoped item creation endpoints', async () => {
    mockService.createSubmodule.mockResolvedValue({ id: 'sm1' });
    mockService.updateSubmodule.mockResolvedValue({ id: 'sm1' });
    mockService.removeSubmodule.mockResolvedValue({ deleted: true });
    mockService.createScopedRequirement.mockResolvedValue({ id: 'rq1' });
    mockService.createScopedTask.mockResolvedValue({ id: 'tk1' });
    mockService.createScopedDecision.mockResolvedValue({ id: 'dc1' });

    await controller.createSubmodule(user, 'm1', { name: 'Sub' } as never);
    await controller.updateSubmodule(user, 'm1', 'sm1', { name: 'Sub 2' } as never);
    await controller.removeSubmodule(user, 'm1', 'sm1');
    await controller.createScopedRequirement(user, 'm1', { title: 'Req' } as never);
    await controller.createScopedTask(user, 'm1', { title: 'Task' } as never);
    await controller.createScopedDecision(user, 'm1', { title: 'ADR' } as never);

    expect(mockService.createSubmodule).toHaveBeenCalledWith('u1', 'm1', { name: 'Sub' });
    expect(mockService.updateSubmodule).toHaveBeenCalledWith('u1', 'm1', 'sm1', { name: 'Sub 2' });
    expect(mockService.removeSubmodule).toHaveBeenCalledWith('u1', 'm1', 'sm1');
    expect(mockService.createScopedRequirement).toHaveBeenCalledWith('u1', 'm1', { title: 'Req' });
    expect(mockService.createScopedTask).toHaveBeenCalledWith('u1', 'm1', { title: 'Task' });
    expect(mockService.createScopedDecision).toHaveBeenCalledWith('u1', 'm1', { title: 'ADR' });
  });
});
