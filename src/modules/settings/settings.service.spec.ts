import { Test, TestingModule } from '@nestjs/testing';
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
    mockPrisma.user.findMany.mockResolvedValue([{ id: 'u1', name: 'Admin', role: 'ADMIN' }]);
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
      };
      return env[key];
    });

    const result = await service.getSettings();

    expect(result.workspace.id).toBe('default');
    expect(result.users).toHaveLength(1);
    expect(result.envStatus).toMatchObject({
      githubOAuth: true,
      githubToken: false,
      groqConfigured: true,
      groqModel: 'openai/gpt-oss-120b',
      smtpConfigured: true,
      smtpFrom: 'ops@example.com',
    });
  });

  it('upserts workspace settings on updateSettings', async () => {
    const dto = {
      workspaceName: 'Platform Ops',
      organizationName: 'Acme',
    } as never;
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
