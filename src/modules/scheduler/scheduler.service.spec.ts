import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerService } from './scheduler.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('SchedulerService', () => {
  let service: SchedulerService;

  const mockPrisma = {
    workspaceSetting: {
      findUnique: vi.fn(),
    },
    deliveryDestination: {
      findMany: vi.fn(),
    },
    deliverySchedule: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    deliveryExecution: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    deliveryAttempt: {
      updateMany: vi.fn(),
    },
    activityLog: {
      create: vi.fn(),
    },
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulerService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<SchedulerService>(SchedulerService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reports SMTP, Resend, and Teams webhook status from ConfigService and WorkspaceSetting', async () => {
    mockPrisma.workspaceSetting.findUnique.mockResolvedValue({
      activeEmailProvider: 'RESEND',
      smtpEnabled: true,
      resendEnabled: true,
    });
    mockConfigService.get.mockImplementation((key: string) => {
      const values: Record<string, string> = {
        'integrations.smtpHost': 'smtp.example.com',
        'integrations.smtpUser': 'ops@example.com',
        'integrations.smtpPass': 'secret',
        'integrations.smtpFrom': 'noreply@example.com',
        'integrations.resendApiKey': 're_123',
        'integrations.resendFrom': 'EngOps <ops@resend.example.com>',
        'integrations.teamsWebhookUrl': 'https://teams.webhook.example',
      };
      return values[key];
    });

    await expect(service.getProviderStatus()).resolves.toEqual({
      smtpConfigured: true,
      smtpHost: 'smtp.example.com',
      smtpFrom: 'noreply@example.com',
      resendConfigured: true,
      resendFrom: 'EngOps <ops@resend.example.com>',
      smtpEnabled: true,
      resendEnabled: true,
      activeEmailProvider: 'RESEND',
      emailReady: true,
      teamsWebhookConfigured: true,
    });
  });

  it('dispatches email through Resend REST API when RESEND is active', async () => {
    mockPrisma.workspaceSetting.findUnique.mockResolvedValue({
      activeEmailProvider: 'RESEND',
      smtpEnabled: false,
      resendEnabled: true,
    });
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'integrations.resendApiKey') return 're_live_key';
      if (key === 'integrations.resendFrom') return 'EngOps <ops@example.com>';
      return '';
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ id: 'email_123' }), { status: 200 }));

    const result = await (
      service as unknown as {
        deliverToChannel: (p: unknown) => Promise<{ ok: boolean; message?: string; error?: string }>;
      }
    ).deliverToChannel({
      channelType: 'EMAIL',
      destination: {
        name: 'Team',
        emailRecipients: ['dev@example.com'],
        ccRecipients: [],
        bccRecipients: [],
        teamsWebhookUrl: null,
        teamsTeamId: null,
        teamsChannelId: null,
      },
      title: 'Weekly Update',
      subject: 'Weekly Update',
      body: 'Shipped Resend support',
      contentType: 'WEEKLY_REPORT',
      projectName: 'EngOps',
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        method: 'POST',
      }),
    );
    expect(result).toEqual({
      ok: true,
      message: 'Resend sent (email_123) to 1 recipient(s)',
    });
  });

  it('rejects schedule creation when runAt is invalid or destinations are missing', async () => {
    await expect(
      service.createSchedule(
        {
          title: 'Daily Sync',
          runAt: 'not-a-date',
          destinationIds: ['d1'],
        } as never,
        'u1',
      ),
    ).rejects.toThrow(BadRequestException);

    mockPrisma.deliveryDestination.findMany.mockResolvedValue([]);
    await expect(
      service.createSchedule(
        {
          title: 'Daily Sync',
          runAt: '2027-01-01T09:00:00Z',
          destinationIds: ['d1'],
        } as never,
        'u1',
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('queues an ad-hoc delivery in AWAITING_APPROVAL when requireApproval is true', async () => {
    mockPrisma.deliveryDestination.findMany.mockResolvedValue([
      { id: 'd1', name: 'Ops Channel', channelType: 'TEAMS_WEBHOOK', isActive: true },
    ]);
    mockPrisma.deliveryExecution.create.mockResolvedValue({
      id: 'exec1',
      status: 'AWAITING_APPROVAL',
      attempts: [{ id: 'att1', status: 'AWAITING_APPROVAL' }],
    });

    const result = await service.triggerAdHocDelivery(
      {
        title: 'Release Update',
        contentType: 'ANNOUNCEMENT',
        subject: 'Update for {{project}}',
        body: 'Shipped {{project}}',
        templateVariables: { project: 'EngOps' },
        destinationIds: ['d1'],
        requireApproval: true,
      } as never,
      'u1',
    );

    expect(mockPrisma.deliveryExecution.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          subject: 'Update for EngOps',
          renderedBody: 'Shipped EngOps',
          status: 'AWAITING_APPROVAL',
        }),
      }),
    );
    expect(result.status).toBe('AWAITING_APPROVAL');
  });

  it('cancels queued execution and rejects cancelling already SENT executions', async () => {
    mockPrisma.deliveryExecution.findUnique.mockResolvedValueOnce(null);
    await expect(service.cancelExecution('missing')).rejects.toThrow(NotFoundException);

    mockPrisma.deliveryExecution.findUnique.mockResolvedValueOnce({ id: 'exec1', status: 'SENT' });
    await expect(service.cancelExecution('exec1')).rejects.toThrow(BadRequestException);

    mockPrisma.deliveryExecution.findUnique.mockResolvedValueOnce({
      id: 'exec2',
      status: 'AWAITING_APPROVAL',
    });
    mockPrisma.deliveryAttempt.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.deliveryExecution.update.mockResolvedValue({
      id: 'exec2',
      status: 'CANCELLED',
      attempts: [],
    });

    const cancelled = await service.cancelExecution('exec2');
    expect(cancelled.status).toBe('CANCELLED');
  });
});
