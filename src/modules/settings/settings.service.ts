import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { EmailProvider } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import type { EmailProviderDto, SettingsDto } from './dto/settings.dto.js';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  private getEmailCredentialsStatus() {
    const smtpConfigured = Boolean(
      this.configService.get<string>('integrations.smtpHost') &&
        this.configService.get<string>('integrations.smtpUser') &&
        this.configService.get<string>('integrations.smtpPass'),
    );
    const smtpFrom = this.configService.get<string>('integrations.smtpFrom') || null;
    const resendConfigured = Boolean(
      this.configService.get<string>('integrations.resendApiKey'),
    );
    const resendFrom = this.configService.get<string>('integrations.resendFrom') || null;
    return { smtpConfigured, smtpFrom, resendConfigured, resendFrom };
  }

  async getSettings() {
    const [workspace, rawUsers, roles] = await Promise.all([
      this.prisma.workspaceSetting.findUnique({ where: { id: 'default' } }),
      this.prisma.user.findMany({
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          name: true,
          email: true,
          designation: true,
          isActive: true,
          roleAssignments: {
            include: { role: { select: { id: true, name: true, isActive: true } } },
          },
        },
      }),
      this.prisma.role.findMany({
        orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
        select: { id: true, name: true, isSystem: true, isActive: true },
      }),
    ]);

    const users = rawUsers.map(({ roleAssignments, ...rest }) => {
      const activeRoleNames = new Set(
        (roleAssignments ?? [])
          .filter((a) => a.role.isActive)
          .map((a) => a.role.name.toLowerCase()),
      );
      const derivedRole = activeRoleNames.has('admin')
        ? 'ADMIN'
        : activeRoleNames.has('project manager')
          ? 'PROJECT_MANAGER'
          : activeRoleNames.has('team member')
            ? 'TEAM_MEMBER'
            : activeRoleNames.has('viewer')
              ? 'VIEWER'
              : 'TEAM_MEMBER';
      return {
        ...rest,
        role: derivedRole,
        roles: roleAssignments.map((link) => link.role),
      };
    });

    const { smtpConfigured, smtpFrom, resendConfigured, resendFrom } =
      this.getEmailCredentialsStatus();

    const baseWorkspace = workspace ?? {
      id: 'default',
      workspaceName: 'Engineering Operations Hub',
      currentPhase: 'Operational Hub',
      description: '',
      defaultTimezone: 'UTC',
      activeEmailProvider: 'NONE' as EmailProvider,
      smtpEnabled: false,
      resendEnabled: false,
    };

    const smtpEnabled = baseWorkspace.smtpEnabled && smtpConfigured;
    const resendEnabled = baseWorkspace.resendEnabled && resendConfigured;
    const activeEmailProvider: EmailProvider =
      baseWorkspace.activeEmailProvider === 'RESEND' && resendEnabled
        ? 'RESEND'
        : baseWorkspace.activeEmailProvider === 'SMTP' && smtpEnabled
          ? 'SMTP'
          : 'NONE';

    return {
      workspace: {
        ...baseWorkspace,
        activeEmailProvider,
        smtpEnabled,
        resendEnabled,
      },
      users,
      roles,
      envStatus: {
        githubOAuth: Boolean(
          this.configService.get<string>('integrations.githubClientId') &&
            this.configService.get<string>('integrations.githubClientSecret'),
        ),
        githubToken: Boolean(this.configService.get<string>('integrations.githubToken')),
        azureOAuth: Boolean(
          this.configService.get<string>('integrations.azureClientId') &&
            this.configService.get<string>('integrations.azureClientSecret'),
        ),
        azurePat: Boolean(this.configService.get<string>('integrations.azureDevOpsPat')),
        azureOrg: this.configService.get<string>('integrations.azureDevOpsOrg') || null,
        groqConfigured: Boolean(this.configService.get<string>('integrations.groqApiKey')),
        groqModel:
          this.configService.get<string>('integrations.groqModel') || 'openai/gpt-oss-120b',
        smtpConfigured,
        smtpFrom,
        resendConfigured,
        resendFrom,
        teamsWebhookConfigured: Boolean(
          this.configService.get<string>('integrations.teamsWebhookUrl'),
        ),
      },
    };
  }

  async updateEmailProvider(dto: EmailProviderDto) {
    const { smtpConfigured, resendConfigured } = this.getEmailCredentialsStatus();

    if (dto.smtpEnabled === true && !smtpConfigured) {
      throw new BadRequestException(
        'SMTP is not available: configure SMTP_HOST, SMTP_USER, and SMTP_PASS on the server.',
      );
    }
    if (dto.resendEnabled === true && !resendConfigured) {
      throw new BadRequestException(
        'Resend is not available: configure RESEND_API_KEY on the server.',
      );
    }
    if (dto.activeEmailProvider === 'SMTP' && !smtpConfigured) {
      throw new BadRequestException(
        'SMTP is not available: configure SMTP_HOST, SMTP_USER, and SMTP_PASS on the server.',
      );
    }
    if (dto.activeEmailProvider === 'RESEND' && !resendConfigured) {
      throw new BadRequestException(
        'Resend is not available: configure RESEND_API_KEY on the server.',
      );
    }

    const existing = await this.prisma.workspaceSetting.findUnique({
      where: { id: 'default' },
    });

    let nextSmtpEnabled =
      (dto.smtpEnabled !== undefined ? dto.smtpEnabled : existing?.smtpEnabled ?? false) &&
      smtpConfigured;
    let nextResendEnabled =
      (dto.resendEnabled !== undefined
        ? dto.resendEnabled
        : existing?.resendEnabled ?? false) && resendConfigured;

    let nextActive: EmailProvider = existing?.activeEmailProvider ?? 'NONE';

    if (dto.activeEmailProvider === 'SMTP') {
      nextSmtpEnabled = true;
      nextActive = 'SMTP';
    } else if (dto.activeEmailProvider === 'RESEND') {
      nextResendEnabled = true;
      nextActive = 'RESEND';
    } else if (dto.activeEmailProvider === 'NONE') {
      nextActive = 'NONE';
    } else {
      if (dto.smtpEnabled === true && nextActive === 'NONE') {
        nextActive = 'SMTP';
      } else if (dto.resendEnabled === true && nextActive === 'NONE') {
        nextActive = 'RESEND';
      }

      if (nextActive === 'SMTP' && !nextSmtpEnabled) {
        nextActive = nextResendEnabled ? 'RESEND' : 'NONE';
      } else if (nextActive === 'RESEND' && !nextResendEnabled) {
        nextActive = nextSmtpEnabled ? 'SMTP' : 'NONE';
      }
    }

    await this.prisma.workspaceSetting.upsert({
      where: { id: 'default' },
      update: {
        activeEmailProvider: nextActive,
        smtpEnabled: nextSmtpEnabled,
        resendEnabled: nextResendEnabled,
      },
      create: {
        id: 'default',
        activeEmailProvider: nextActive,
        smtpEnabled: nextSmtpEnabled,
        resendEnabled: nextResendEnabled,
      },
    });

    return this.getSettings();
  }

  async updateSettings(dto: SettingsDto) {
    return this.prisma.workspaceSetting.upsert({
      where: { id: 'default' },
      update: {
        workspaceName: dto.workspaceName,
        currentPhase: dto.currentPhase,
        description: dto.description || null,
        ...(dto.defaultTimezone ? { defaultTimezone: dto.defaultTimezone } : {}),
      },
      create: {
        id: 'default',
        workspaceName: dto.workspaceName,
        currentPhase: dto.currentPhase,
        description: dto.description || null,
        defaultTimezone: dto.defaultTimezone || 'Asia/Kolkata',
      },
    });
  }
}
