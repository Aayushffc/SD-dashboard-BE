import { Test, TestingModule } from '@nestjs/testing';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';

describe('AiController', () => {
  let controller: AiController;

  const mockAiService = {
    getWorkspace: vi.fn(),
    linkProjectContext: vi.fn(),
    extractUploadedFiles: vi.fn(),
    generateTickets: vi.fn(),
    generateMomFromTranscript: vi.fn(),
  };

  const user = { id: 'u1' } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AiController],
      providers: [{ provide: AiService, useValue: mockAiService }],
    }).compile();

    controller = module.get<AiController>(AiController);
  });

  it('returns AI workspace data and links project context', async () => {
    mockAiService.getWorkspace.mockResolvedValue({ projects: [] });
    mockAiService.linkProjectContext.mockResolvedValue({ linked: true });

    await expect(controller.getWorkspace()).resolves.toEqual({ projects: [] });
    await controller.linkContext({ projectId: 'p1', repositoryIds: ['r1'] } as never);

    expect(mockAiService.linkProjectContext).toHaveBeenCalledWith({
      projectId: 'p1',
      repositoryIds: ['r1'],
    });
  });

  it('delegates file extraction, ticket generation, and MOM generation', async () => {
    const files = [{ originalname: 'notes.txt', buffer: Buffer.from('hello') }] as never;
    mockAiService.extractUploadedFiles.mockResolvedValue({ files: [{ name: 'notes.txt', text: 'hello' }] });
    mockAiService.generateTickets.mockResolvedValue({ items: [] });
    mockAiService.generateMomFromTranscript.mockResolvedValue({ title: 'Weekly Sync' });

    await controller.extractFiles(files);
    await controller.generateTickets(user, { projectId: 'p1', requirement: 'Add auth' } as never);
    await controller.generateMom({ transcript: 'Alice: Done.' } as never);

    expect(mockAiService.extractUploadedFiles).toHaveBeenCalledWith(files);
    expect(mockAiService.generateTickets).toHaveBeenCalledWith('u1', {
      projectId: 'p1',
      requirement: 'Add auth',
    });
    expect(mockAiService.generateMomFromTranscript).toHaveBeenCalledWith({
      transcript: 'Alice: Done.',
    });
  });
});
