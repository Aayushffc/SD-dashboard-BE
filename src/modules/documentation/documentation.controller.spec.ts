import { Test, TestingModule } from '@nestjs/testing';
import { DocumentationController } from './documentation.controller.js';
import { DocumentationService } from './documentation.service.js';

describe('DocumentationController', () => {
  let controller: DocumentationController;

  const mockDocsService = {
    listProject: vi.fn(),
    getAiContext: vi.fn(),
    listRevisions: vi.fn(),
    restoreRevision: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };

  const user = { id: 'u1' } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DocumentationController],
      providers: [{ provide: DocumentationService, useValue: mockDocsService }],
    }).compile();

    controller = module.get<DocumentationController>(DocumentationController);
  });

  it('lists project docs and AI context', async () => {
    mockDocsService.listProject.mockResolvedValue({ documents: [] });
    mockDocsService.getAiContext.mockResolvedValue({ summary: 'context' });

    await expect(controller.listProject('p1')).resolves.toEqual({ documents: [] });
    await expect(controller.getAiContext()).resolves.toEqual({ summary: 'context' });
  });

  it('creates, updates, and removes documents', async () => {
    const dto = { title: 'Spec', category: 'PRODUCT_OVERVIEW', content: 'Body' } as never;
    mockDocsService.create.mockResolvedValue({ id: 'd1' });
    mockDocsService.update.mockResolvedValue({ id: 'd1', version: 2 });
    mockDocsService.remove.mockResolvedValue({ deleted: true });

    await controller.create(user, dto);
    await controller.update(user, 'd1', dto);
    await controller.remove('d1');

    expect(mockDocsService.create).toHaveBeenCalledWith('u1', dto);
    expect(mockDocsService.update).toHaveBeenCalledWith('u1', 'd1', dto);
    expect(mockDocsService.remove).toHaveBeenCalledWith('d1');
  });

  it('lists and restores document revisions', async () => {
    mockDocsService.listRevisions.mockResolvedValue({ currentVersion: 2, revisions: [] });
    mockDocsService.restoreRevision.mockResolvedValue({ id: 'd1', version: 3 });

    await expect(controller.listRevisions('d1')).resolves.toEqual({
      currentVersion: 2,
      revisions: [],
    });
    await expect(controller.restoreRevision(user, 'd1', 'r1')).resolves.toEqual({
      id: 'd1',
      version: 3,
    });
    expect(mockDocsService.restoreRevision).toHaveBeenCalledWith('u1', 'd1', 'r1');
  });
});
