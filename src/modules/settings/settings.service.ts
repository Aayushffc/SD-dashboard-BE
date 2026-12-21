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
          role: true,
          designation: true,
          isActive: true,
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
        githubToken: Boolean(this.configService.get<string>('integrations.githubToken')),
        azurePat: Boolean(this.configService.get<string>('integrations.azureDevOpsPat')),
        openAiKey: Boolean(this.configService.get<string>('integrations.openAiApiKey')),
        bedrockConfigured: Boolean(
          this.configService.get<string>('integrations.awsBedrockModelId'),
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
      },
      create: {
        id: 'default',
        workspaceName: dto.workspaceName,
        currentPhase: dto.currentPhase,
        description: dto.description || null,
      },
    });
  }
}
