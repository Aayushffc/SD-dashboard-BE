import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SettingsService } from './settings.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('SettingsService', () => {
  let service: SettingsService;

  const mockPrisma = {
    workspaceSetting: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    user: {
      findMany: vi.fn(),
    },
    role: {
      findMany: vi.fn(),
    },
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  it('returns fallback workspace defaults and env integration status when no row exists', async () => {
    mockPrisma.workspaceSetting.findUnique.mockResolvedValue(null);
    mockPrisma.user.findMany.mockResolvedValue([{ id: 'u1', name: 'Admin', roleAssignments: [] }]);
    mockConfigService.get.mockImplementation((key: string) => {
      const env: Record<string, string> = {
        'integrations.githubClientId': 'gh-id',
        'integrations.githubClientSecret': 'gh-sec',
        'integrations.groqApiKey': 'groq-key',
        'integrations.groqModel': 'openai/gpt-oss-120b',
        'integrations.smtpHost': 'smtp.example.com',
        'integrations.smtpUser': 'mailer',
        'integrations.smtpPass': 'smtp-pass',
        'integrations.smtpFrom': 'ops@example.com',
        'integrations.resendApiKey': 're_test_123',
        'integrations.resendFrom': 'ops@resend.example.com',
      };
      return env[key];
    });

    const result = await service.getSettings();

    expect(result.workspace.id).toBe('default');
    expect(result.workspace.activeEmailProvider).toBe('NONE');
    expect(result.users).toHaveLength(1);
    expect(result.envStatus).toMatchObject({
      githubOAuth: true,
      githubToken: false,
      groqConfigured: true,
      groqModel: 'openai/gpt-oss-120b',
      smtpConfigured: true,
      smtpFrom: 'ops@example.com',
      resendConfigured: true,
      resendFrom: 'ops@resend.example.com',
    });
  });

  it('rejects enabling SMTP or Resend when credentials are missing', async () => {
    mockConfigService.get.mockReturnValue('');

    await expect(
      service.updateEmailProvider({ smtpEnabled: true }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateEmailProvider({ resendEnabled: true }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.updateEmailProvider({ activeEmailProvider: 'RESEND' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('activates Resend when credentials exist and updates WorkspaceSetting', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'integrations.resendApiKey') return 're_live_123';
      if (key === 'integrations.resendFrom') return 'EngOps <ops@example.com>';
      return '';
    });
    mockPrisma.workspaceSetting.findUnique
      .mockResolvedValueOnce({
        id: 'default',
        activeEmailProvider: 'NONE',
        smtpEnabled: false,
        resendEnabled: false,
      })
      .mockResolvedValueOnce({
        id: 'default',
        workspaceName: 'EngOps',
        currentPhase: 'Operational Hub',
        description: '',
        defaultTimezone: 'UTC',
        activeEmailProvider: 'RESEND',
        smtpEnabled: false,
        resendEnabled: true,
      });
    mockPrisma.workspaceSetting.upsert.mockResolvedValue({});
    mockPrisma.user.findMany.mockResolvedValue([]);

    const result = await service.updateEmailProvider({
      activeEmailProvider: 'RESEND',
    });

    expect(mockPrisma.workspaceSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: {
          activeEmailProvider: 'RESEND',
          smtpEnabled: false,
          resendEnabled: true,
        },
      }),
    );
    expect(result.workspace.activeEmailProvider).toBe('RESEND');
    expect(result.workspace.resendEnabled).toBe(true);
  });

  it('upserts workspace settings on updateSettings', async () => {
    const dto = {
      workspaceName: 'Platform Ops',
      currentPhase: 'Phase 1',
    };
    mockPrisma.workspaceSetting.upsert.mockResolvedValue({ id: 'default', ...dto });

    const result = await service.updateSettings(dto);

    expect(mockPrisma.workspaceSetting.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'default' },
      }),
    );
    expect(result.workspaceName).toBe('Platform Ops');
  });
});
