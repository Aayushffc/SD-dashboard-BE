import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiService } from './ai.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('AiService', () => {
  let service: AiService;

  const mockPrisma = {
    project: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
    },
    repositoryConnection: {
      findMany: vi.fn(),
    },
    azureDevOpsConnection: {
      findMany: vi.fn(),
    },
    document: {
      count: vi.fn(),
    },
    azureWorkItem: {
      count: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<AiService>(AiService);
  });

  it('returns AI workspace configuration and aggregate stats', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'integrations.groqApiKey') return 'gsk-test';
      if (key === 'integrations.groqModel') return 'openai/gpt-oss-120b';
      return undefined;
    });
    mockPrisma.project.findMany.mockResolvedValue([
      { id: 'p1', code: 'ENG', name: 'EngOps' },
    ]);
    mockPrisma.repositoryConnection.findMany.mockResolvedValue([]);
    mockPrisma.azureDevOpsConnection.findMany.mockResolvedValue([]);
    mockPrisma.document.count.mockResolvedValue(4);
    mockPrisma.azureWorkItem.count.mockResolvedValue(12);

    const result = await service.getWorkspace();

    expect(result.aiConfigured).toBe(true);
    expect(result.model).toBe('openai/gpt-oss-120b');
    expect(result.stats).toEqual({
      projectsCount: 1,
      reposCount: 0,
      docsCount: 4,
      workItemsCount: 12,
    });
  });

  it('throws NotFoundException when linking context for a missing Hub project', async () => {
    mockPrisma.project.findUnique.mockResolvedValue(null);

    await expect(
      service.linkProjectContext({
        projectId: 'missing',
        repositoryIds: ['r1'],
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('links deduplicated repositories to a Hub project inside a transaction', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      code: 'ENG',
      name: 'EngOps',
    });
    const repoUpdateMany = vi.fn().mockResolvedValue({ count: 2 });
    mockPrisma.$transaction.mockImplementation(
      async (cb: (tx: unknown) => Promise<void>) =>
        cb({
          repositoryConnection: { updateMany: repoUpdateMany },
          azureDevOpsConnection: {
            findUnique: vi.fn(),
            deleteMany: vi.fn(),
            update: vi.fn(),
          },
          azureWorkItem: { updateMany: vi.fn() },
        }),
    );

    const result = await service.linkProjectContext({
      projectId: 'p1',
      repositoryId: 'r1',
      repositoryIds: ['r1', 'r2'],
    });

    expect(repoUpdateMany).toHaveBeenCalledWith({
      where: { id: { in: ['r1', 'r2'] } },
      data: { projectId: 'p1' },
    });
    expect(result.linkedReposCount).toBe(2);
  });

  describe('extractUploadedFiles', () => {
    it('rejects empty upload list and unsupported file formats', async () => {
      await expect(service.extractUploadedFiles([])).rejects.toThrow(
        BadRequestException,
      );

      await expect(
        service.extractUploadedFiles([
          {
            originalname: 'archive.exe',
            mimetype: 'application/octet-stream',
            size: 12,
            buffer: Buffer.from('binary'),
          } as Express.Multer.File,
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('extracts text and cleans VTT subtitle timestamps while truncating oversized files', async () => {
      const longLine = 'A'.repeat(30050);
      const vttContent = [
        'WEBVTT',
        '',
        '00:00:01.000 --> 00:00:03.000',
        '<v Alice>We finished the API tests.</v>',
        '',
        longLine,
      ].join('\n');

      const result = await service.extractUploadedFiles([
        {
          originalname: 'meeting.vtt',
          mimetype: 'text/vtt',
          size: vttContent.length,
          buffer: Buffer.from(vttContent, 'utf8'),
        } as Express.Multer.File,
      ]);

      expect(result.files).toHaveLength(1);
      expect(result.files[0].name).toBe('meeting.vtt');
      expect(result.files[0].truncated).toBe(true);
      expect(result.files[0].charCount).toBe(30000);
      expect(result.files[0].extractedText).toContain(
        'Alice: We finished the API tests.',
      );
    });
  });

  it('requires GROQ_API_KEY before generating tickets or MOM', async () => {
    mockConfigService.get.mockReturnValue('');

    await expect(
      service.generateTickets('u1', {
        projectId: 'p1',
        prompt: 'Add RBAC',
      } as never),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.generateMomFromTranscript({
        transcript: 'Alice: Let us ship.',
      } as never),
    ).rejects.toThrow(BadRequestException);
  });

  it('analyzes a client brief and returns requested vs recommended tech stack and requirements', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'integrations.groqApiKey') return 'gsk-test';
      if (key === 'integrations.groqModel') return 'openai/gpt-oss-120b';
      return undefined;
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  projectTitle: 'Client Portal MVP',
                  summary: 'Subscription client portal with Stripe billing.',
                  complexity: 'Medium',
                  providedTechStack: ['Next.js', 'Stripe'],
                  recommendedTechStack: [
                    {
                      category: 'Frontend',
                      technology: 'Next.js',
                      status: 'requested',
                      reason: 'Explicitly requested by the client.',
                    },
                    {
                      category: 'Database',
                      technology: 'PostgreSQL + Prisma',
                      status: 'recommended',
                      reason: 'Relational store for billing and tenant data.',
                    },
                  ],
                  coreRequirements: [
                    {
                      title: 'Subscription Billing',
                      category: 'Payments',
                      priority: 'Must-Have',
                      details:
                        'Integrate Stripe Checkout and customer portal webhooks.',
                    },
                  ],
                  existingInfra: ['Vercel deployment'],
                  openQuestions: [
                    'Will team members need role-based permissions?',
                  ],
                  actionPlan: [
                    'Confirm billing tiers and webhook rules with client',
                    'Set up PostgreSQL schema and Stripe Checkout endpoints',
                  ],
                  markdownSummary: '# Client Portal MVP\n\nSummary here.',
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    const res = await service.analyzeProjectBrief({
      brief:
        'Looking for a Next.js developer to build a client portal with Stripe subscriptions.',
      clientContext: 'Upwork',
      attachedFiles: [],
    });

    expect(res.projectTitle).toBe('Client Portal MVP');
    expect(res.providedTechStack).toEqual(['Next.js', 'Stripe']);
    expect(res.recommendedTechStack).toHaveLength(1);
    expect(res.recommendedTechStack[0].technology).toBe('PostgreSQL + Prisma');
    expect(res.complexity).toBe('Medium');
    expect(res.existingInfra).toEqual(['Vercel deployment']);
    expect(res.actionPlan).toHaveLength(2);
    fetchSpy.mockRestore();
  });
});
