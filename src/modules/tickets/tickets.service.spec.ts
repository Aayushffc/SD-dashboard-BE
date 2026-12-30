import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../database/prisma.service.js';
import { TicketsService } from './tickets.service.js';
import { generateTemplateTicketsSchema } from './dto/tickets.dto.js';
import { buildTemplateTickets } from './ticket-templates.js';

describe('TicketsService', () => {
  let service: TicketsService;

  const mockPrisma = {
    project: { findUnique: vi.fn() },
    azureDevOpsConnection: { findUnique: vi.fn() },
    ticketTemplate: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TicketsService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<TicketsService>(TicketsService);
  });

  it('generates an Epic > Feature > Story > Tasks tree deterministically without AI', async () => {
    mockPrisma.project.findUnique.mockResolvedValue({
      id: 'p1',
      code: 'ENG',
      name: 'Engineering Hub',
    });
    mockPrisma.azureDevOpsConnection.findUnique.mockResolvedValue({
      organization: 'acme',
      azureProject: 'EngOps',
    });

    const result = await service.generateFromTemplate({
      title: 'User login audit log',
      description: 'Record every successful login and expose an admin query view.',
      requirementType: 'SECURITY',
      priority: 2,
      acceptanceCriteria: '',
      requirementCode: 'REQ-101',
      projectId: 'p1',
      azureConnectionId: 'az1',
    });

    expect(result.model).toBe('template-engine');
    expect(result.fileName).toBe('eng-template-tickets.csv');
    expect(result.tickets[0]).toMatchObject({
      ref: 'EPIC-1',
      parentRef: '',
      workItemType: 'Epic',
    });
    expect(result.tickets[1]).toMatchObject({
      ref: 'FEAT-1',
      parentRef: 'EPIC-1',
      workItemType: 'Feature',
    });
    expect(result.tickets[2]).toMatchObject({
      ref: 'STORY-1',
      parentRef: 'FEAT-1',
      workItemType: 'User Story',
      effort: 3,
    });
    const tasks = result.tickets.slice(3);
    expect(tasks).toHaveLength(5);
    expect(tasks.every((t) => t.parentRef === 'STORY-1')).toBe(true);
    expect(tasks.every((t) => t.priority === 2 && t.areaPath === 'EngOps')).toBe(true);
    expect(tasks.some((t) => t.layer === 'BE' && t.title.startsWith('[BE] '))).toBe(true);
    expect(tasks.some((t) => t.layer === 'FE' && t.title.startsWith('[FE] '))).toBe(true);
    expect(tasks.some((t) => t.layer === 'QA' && t.title.startsWith('[QA] '))).toBe(true);
    expect(tasks[0].tags).toContain('REQ-101');
    expect(tasks[0].tags).toContain('template');
    expect(result.tickets[2].acceptanceCriteria).toContain(
      'Given REQ-101 is in scope, when User login audit log is used',
    );
    expect(result.csvContent.split('\r\n').length).toBe(result.tickets.length + 1);
    expect(result.analysis.summary).toContain('no AI');
    expect(result.contextSummary.azureProject).toBe('acme/EngOps');
  });

  it('uses default priority and REQ code when template inputs omit them', async () => {
    mockPrisma.project.findUnique.mockResolvedValue(null);
    mockPrisma.azureDevOpsConnection.findUnique.mockResolvedValue(null);
    mockPrisma.ticketTemplate.findUnique.mockResolvedValue(null);

    const dto = generateTemplateTicketsSchema.parse({
      title: 'Audit log',
      description: 'Record every login event for administrators.',
      projectId: 'p1',
    });
    const result = await service.generateFromTemplate(dto);

    expect(result.tickets.every((ticket) => ticket.priority === 2)).toBe(true);
    expect(result.tickets[0].acceptanceCriteria).toContain('Given REQ is in scope');
    expect(result.tickets.slice(3).every((ticket) => ticket.tags.includes('REQ'))).toBe(true);
  });

  it('generates distinct default Epic, Feature, and User Story templates', () => {
    const tickets = buildTemplateTickets({
      code: 'REQ-8',
      title: 'Export CSV',
      description: 'Download the ticket table as a CSV file.',
      requirementType: 'FUNCTIONAL',
      priority: 2,
      acceptanceCriteria: '',
      areaPath: 'Engineering',
    });

    expect(tickets[0]).toMatchObject({
      title: 'Export CSV',
      description:
        'Epic goal: Download the ticket table as a CSV file.\n\nDeliver Export CSV across the product.',
    });
    expect(tickets[1]).toMatchObject({
      title: 'Feature: Export CSV',
      description:
        'Feature scope: Download the ticket table as a CSV file.\n\nSupports the Export CSV epic.',
    });
    expect(tickets[2]).toMatchObject({
      title: 'Story: Export CSV',
      description:
        'User story: Export CSV\n\nValue: Download the ticket table as a CSV file.',
    });
    for (const ticket of tickets.slice(0, 3)) {
      expect(`${ticket.title} ${ticket.description}`).not.toContain('{{');
    }
  });

  it('normalises user supplied acceptance criteria to bullets on the fixed tree', () => {
    const tickets = buildTemplateTickets({
      code: 'REQ-7',
      title: 'Export CSV',
      description: 'Download the ticket table as a CSV file.',
      requirementType: 'FUNCTIONAL',
      priority: 1,
      acceptanceCriteria: 'Clicking export downloads a file\nHeader row matches columns',
      areaPath: 'Engineering',
    });

    expect(tickets[0]).toMatchObject({
      ref: 'EPIC-1',
      parentRef: '',
      workItemType: 'Epic',
    });
    expect(tickets[2]).toMatchObject({
      ref: 'STORY-1',
      parentRef: 'FEAT-1',
      workItemType: 'User Story',
      effort: 5,
      priority: 1,
    });
    expect(tickets[2].acceptanceCriteria).toBe(
      '- Clicking export downloads a file\n- Header row matches columns',
    );
    expect(tickets.slice(1).every((t) => t.parentRef !== '')).toBe(true);
  });

  it('includes BE, FE and QA tasks for every requirement type', () => {
    const types = [
      'FUNCTIONAL',
      'NON_FUNCTIONAL',
      'TECHNICAL',
      'SECURITY',
      'INFRASTRUCTURE',
      'INTEGRATION',
      'UX_UI',
    ] as const;

    for (const requirementType of types) {
      const tickets = buildTemplateTickets({
        code: 'REQ-9',
        title: 'Health endpoint',
        description: 'Expose a readiness endpoint returning service status.',
        requirementType,
        priority: 4,
        acceptanceCriteria: '',
        areaPath: 'Engineering',
      });
      const layers = new Set(tickets.slice(3).map((t) => t.layer));
      expect(layers.has('BE')).toBe(true);
      expect(layers.has('FE')).toBe(true);
      expect(layers.has('QA')).toBe(true);
    }
  });

  it('splits multi-clause scope descriptions into tasks and infers layers', () => {
    const tickets = buildTemplateTickets({
      code: 'REQ-11',
      title: 'Checkout redesign',
      description:
        'Build the checkout page layout component\nAdd the payment API endpoint and schema\nWrite e2e checkout tests',
      requirementType: 'UX_UI',
      priority: 2,
      acceptanceCriteria: '',
      areaPath: 'Engineering',
    });

    const tasks = tickets.slice(3);
    expect(tasks).toHaveLength(5);
    expect(tasks[0].title).toBe('[FE] Implement: Build the checkout page layout component');
    expect(tasks[1].title).toBe('[BE] Implement: Add the payment API endpoint and schema');
    expect(tasks[2].title).toBe('[QA] Implement: Write e2e checkout tests');
    expect(tasks[3].layer).toBe('QA');
    expect(tasks[4].layer).toBe('QA');
  });

  it('adds a fallback FE task when scope clauses infer no frontend work', () => {
    const tickets = buildTemplateTickets({
      code: 'REQ-12',
      title: 'Audit pipeline',
      description: 'Create the audit database schema\nAdd the audit service endpoint',
      requirementType: 'TECHNICAL',
      priority: 3,
      acceptanceCriteria: '',
      areaPath: 'Engineering',
    });

    const tasks = tickets.slice(3);
    expect(tasks.filter((t) => t.layer === 'FE')).toHaveLength(1);
    expect(tasks.some((t) => t.title.startsWith('[FE] Integrate UI states'))).toBe(true);
  });

  it('lists all requirement types with built-in defaults merged with saved overrides', async () => {
    const savedTask = {
      layer: 'FE' as const,
      titlePattern: 'Custom FE for {{title}}',
      descriptionPattern: 'Custom FE scope: {{description}}',
      effort: 5,
      tags: ['frontend'],
    };
    const savedHierarchy = {
      epic: { titlePattern: 'Epic: {{title}}', descriptionPattern: 'Epic: {{description}}' },
      feature: { titlePattern: 'Feature: {{title}}', descriptionPattern: 'Feature: {{description}}' },
      story: { titlePattern: 'Story: {{title}}', descriptionPattern: 'Story: {{description}}' },
    };
    mockPrisma.ticketTemplate.findMany.mockResolvedValue([
      {
        requirementType: 'SECURITY',
        tasks: [savedTask],
        updatedAt: new Date('2026-12-31T10:00:00.000Z'),
      },
      {
        requirementType: 'TECHNICAL',
        tasks: { ...savedHierarchy, tasks: [savedTask] },
        updatedAt: new Date('2026-12-31T12:00:00.000Z'),
      },
    ]);

    const templates = await service.listTemplates();

    expect(templates).toHaveLength(7);
    const security = templates.find((t) => t.requirementType === 'SECURITY');
    expect(security).toMatchObject({
      label: 'Security',
      blueprint: { tasks: [savedTask] },
      isCustomized: true,
      updatedAt: '2026-12-31T10:00:00.000Z',
    });
    expect(security?.blueprint.epic).toEqual(security?.defaultBlueprint.epic);
    expect(security?.defaultBlueprint.tasks.length).toBeGreaterThan(0);

    const technical = templates.find((t) => t.requirementType === 'TECHNICAL');
    expect(technical).toMatchObject({
      blueprint: { ...savedHierarchy, tasks: [savedTask] },
      isCustomized: true,
      updatedAt: '2026-12-31T12:00:00.000Z',
    });

    const functional = templates.find((t) => t.requirementType === 'FUNCTIONAL');
    expect(functional).toMatchObject({ isCustomized: false, updatedAt: null });
    expect(functional?.blueprint).toEqual(functional?.defaultBlueprint);
  });

  it('saves custom templates without requiring FE tasks and resets to default', async () => {
    const customTasks = [
      {
        layer: 'FE' as const,
        titlePattern: 'Custom FE for {{title}}',
        descriptionPattern: 'Custom description for {{description}}',
        effort: 3,
        tags: ['frontend'],
      },
    ];
    const customHierarchy = {
      epic: { titlePattern: 'Epic: {{title}}', descriptionPattern: 'Epic scope: {{description}}' },
      feature: { titlePattern: 'Feature: {{title}}', descriptionPattern: 'Feature scope: {{description}}' },
      story: { titlePattern: 'Story: {{title}} ({{code}})', descriptionPattern: 'Story scope: {{description}}' },
    };
    const customBlueprint = { ...customHierarchy, tasks: customTasks };
    mockPrisma.ticketTemplate.upsert.mockResolvedValue({
      requirementType: 'FUNCTIONAL',
      tasks: customBlueprint,
      updatedAt: new Date('2026-12-31T11:00:00.000Z'),
    });

    const saved = await service.updateTemplate('FUNCTIONAL', customBlueprint);
    expect(saved).toMatchObject({
      requirementType: 'FUNCTIONAL',
      blueprint: customBlueprint,
      isCustomized: true,
      updatedAt: '2026-12-31T11:00:00.000Z',
    });
    expect(saved.defaultBlueprint.tasks.length).toBeGreaterThan(0);
    expect(mockPrisma.ticketTemplate.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { requirementType: 'FUNCTIONAL' },
        update: { tasks: customBlueprint },
        create: { requirementType: 'FUNCTIONAL', tasks: customBlueprint },
      }),
    );

    const beOnlyBlueprint = {
      ...customHierarchy,
      tasks: [
        {
          layer: 'BE' as const,
          titlePattern: 'BE only {{title}}',
          descriptionPattern: 'No frontend task here',
          effort: 2,
          tags: [],
        },
      ],
    };
    mockPrisma.ticketTemplate.upsert.mockResolvedValueOnce({
      requirementType: 'FUNCTIONAL',
      tasks: beOnlyBlueprint,
      updatedAt: new Date('2026-12-31T11:30:00.000Z'),
    });
    const beOnlySaved = await service.updateTemplate('FUNCTIONAL', beOnlyBlueprint);
    expect(beOnlySaved.blueprint).toEqual(beOnlyBlueprint);

    await expect(
      service.updateTemplate('UNKNOWN', customBlueprint),
    ).rejects.toBeInstanceOf(BadRequestException);

    mockPrisma.ticketTemplate.deleteMany.mockResolvedValue({ count: 1 });
    const reset = await service.resetTemplate('FUNCTIONAL');
    expect(reset.isCustomized).toBe(false);
    expect(reset.updatedAt).toBeNull();
    expect(reset.blueprint).toEqual(reset.defaultBlueprint);
    expect(mockPrisma.ticketTemplate.deleteMany).toHaveBeenCalledWith({
      where: { requirementType: 'FUNCTIONAL' },
    });
  });

  it('generates tickets from saved hierarchy and task blueprints even when scope has multiple clauses', async () => {
    mockPrisma.project.findUnique.mockResolvedValue(null);
    mockPrisma.azureDevOpsConnection.findUnique.mockResolvedValue(null);
    mockPrisma.ticketTemplate.findUnique.mockResolvedValue({
      requirementType: 'FUNCTIONAL',
      tasks: {
        epic: {
          titlePattern: 'Epic: {{title}} ({{code}})',
          descriptionPattern: 'Epic scope: {{description}}',
        },
        feature: {
          titlePattern: 'Feature: {{title}}',
          descriptionPattern: 'Feature scope: {{description}}',
        },
        story: {
          titlePattern: 'Story: {{title}}',
          descriptionPattern: 'Story scope: {{description}}',
        },
        tasks: [
          {
            layer: 'FE',
            titlePattern: 'Custom FE for {{title}} ({{code}})',
            descriptionPattern: 'Custom scope: {{description}}',
            effort: 5,
            tags: ['custom'],
          },
        ],
      },
      updatedAt: new Date(),
    });

    const result = await service.generateFromTemplate({
      title: 'Checkout redesign',
      description: 'Build the checkout layout\nWire the payment form into the UI',
      requirementType: 'FUNCTIONAL',
      priority: 2,
      acceptanceCriteria: '',
      requirementCode: 'REQ-77',
      projectId: 'p1',
      azureConnectionId: null,
    });

    const scope = 'Build the checkout layout\nWire the payment form into the UI';
    expect(result.tickets[0]).toMatchObject({
      ref: 'EPIC-1',
      title: 'Epic: Checkout redesign (REQ-77)',
      description: `Epic scope: ${scope}`,
    });
    expect(result.tickets[1]).toMatchObject({
      ref: 'FEAT-1',
      title: 'Feature: Checkout redesign',
      description: `Feature scope: ${scope}`,
    });
    expect(result.tickets[2]).toMatchObject({
      ref: 'STORY-1',
      title: 'Story: Checkout redesign',
      description: `Story scope: ${scope}`,
    });
    const tasks = result.tickets.slice(3);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      layer: 'FE',
      title: '[FE] Custom FE for Checkout redesign (REQ-77)',
      effort: 5,
    });
    expect(tasks[0].description).toContain('Custom scope:');
    expect(tasks[0].tags).toContain('custom');
    expect(tasks[0].tags).toContain('REQ-77');
    expect(result.analysis.summary).toContain('saved Functional template');
  });
});
