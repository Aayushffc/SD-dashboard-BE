import { Test, TestingModule } from '@nestjs/testing';
import { AiController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { AzureDevopsService } from '../azure-devops/azure-devops.service.js';

describe('AiController', () => {
  let controller: AiController;

  const mockAiService = {
    getWorkspace: vi.fn(),
    linkProjectContext: vi.fn(),
    extractUploadedFiles: vi.fn(),
    generateTickets: vi.fn(),
    generateMomFromTranscript: vi.fn(),
    analyzeProjectBrief: vi.fn(),
  };

  const mockAzureDevopsService = {
    createWorkItemsFromAiTickets: vi.fn(),
  };

  const user = { id: 'u1' } as never;

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AiController],
      providers: [
        { provide: AiService, useValue: mockAiService },
        { provide: AzureDevopsService, useValue: mockAzureDevopsService },
      ],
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
    await controller.analyzeProjectBrief({ brief: 'Build a SaaS portal with Stripe billing.' } as never);

    expect(mockAiService.extractUploadedFiles).toHaveBeenCalledWith(files);
    expect(mockAiService.generateTickets).toHaveBeenCalledWith('u1', {
      projectId: 'p1',
      requirement: 'Add auth',
    });
    expect(mockAiService.generateMomFromTranscript).toHaveBeenCalledWith({
      transcript: 'Alice: Done.',
    });
    expect(mockAiService.analyzeProjectBrief).toHaveBeenCalledWith({
      brief: 'Build a SaaS portal with Stripe billing.',
    });
  });

  it('delegates direct Azure DevOps ticket push to AzureDevopsService', async () => {
    const payload = {
      azureConnectionId: 'az1',
      tickets: [{ ref: 'FEAT-1', workItemType: 'Feature', title: 'Auth' }],
    } as never;
    const expected = { createdCount: 1, createdItems: [{ ref: 'FEAT-1', externalId: 101 }] };
    mockAzureDevopsService.createWorkItemsFromAiTickets.mockResolvedValue(expected);

    await expect(controller.pushAzureTickets(user, payload)).resolves.toEqual(expected);
    expect(mockAzureDevopsService.createWorkItemsFromAiTickets).toHaveBeenCalledWith(
      'u1',
      payload,
    );
  });
});
