import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import type { SettingsDto } from './dto/settings.dto.js';

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async getSettings() {
    const [workspace, users] = await Promise.all([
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
    ]);

    return {
      workspace: workspace ?? {
        id: 'default',
        workspaceName: 'Engineering Operations Hub',
        currentPhase: 'Operational Hub',
        description: '',
        defaultTimezone: 'UTC',
      },
      users,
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
        smtpConfigured: Boolean(
          this.configService.get<string>('integrations.smtpHost') &&
            this.configService.get<string>('integrations.smtpUser') &&
            this.configService.get<string>('integrations.smtpPass'),
        ),
        smtpFrom: this.configService.get<string>('integrations.smtpFrom') || null,
        teamsWebhookConfigured: Boolean(
          this.configService.get<string>('integrations.teamsWebhookUrl'),
        ),
      },
    };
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
