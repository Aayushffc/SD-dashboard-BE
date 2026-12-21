import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import type { AzureConnectDto } from './dto/azure-devops.dto.js';

function fieldString(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

@Injectable()
export class AzureDevopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async listWorkspace() {
    const [connections, workItems, projects] = await Promise.all([
      this.prisma.azureDevOpsConnection.findMany({
        orderBy: { updatedAt: 'desc' },
        include: {
          project: { select: { id: true, code: true, name: true } },
        },
      }),
      this.prisma.azureWorkItem.findMany({
        take: 100,
        orderBy: [{ updatedAt: 'desc' }],
        include: {
          project: { select: { id: true, code: true, name: true } },
        },
      }),
      this.prisma.project.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true },
      }),
    ]);

    return {
      connections,
      workItems,
      projects,
      hasEnvPat: Boolean(this.configService.get<string>('integrations.azureDevOpsPat')),
    };
  }

  async connectAndSync(dto: AzureConnectDto) {
    const { projectId, organization, azureProject, pat } = dto;
    const envPat = this.configService.get<string>('integrations.azureDevOpsPat');
    const activePat = pat?.trim() || envPat?.trim();

    await this.prisma.azureDevOpsConnection.upsert({
      where: { projectId },
      update: { organization, azureProject },
      create: { projectId, organization, azureProject },
    });

    if (!activePat) {
      return {
        syncedCount: 0,
        message:
          'Connection saved. Provide an Azure DevOps PAT (or set AZURE_DEVOPS_PAT) to pull work items.',
      };
    }

    const basicAuth = Buffer.from(`:${activePat}`).toString('base64');
    const wiqlUrl = `https://dev.azure.com/${encodeURIComponent(
      organization,
    )}/${encodeURIComponent(azureProject)}/_apis/wit/wiql?api-version=7.1`;

    const wiqlRes = await fetch(wiqlUrl, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        query:
          'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.ChangedDate] DESC',
      }),
    });

    if (!wiqlRes.ok) {
      throw new BadRequestException(
        `Azure DevOps API error (${wiqlRes.status}). Check org, project, and PAT.`,
      );
    }

    const wiqlData = (await wiqlRes.json()) as { workItems?: { id: number }[] };
    const ids = (wiqlData.workItems ?? []).slice(0, 50).map((w) => w.id);

    if (ids.length > 0) {
      const batchUrl = `https://dev.azure.com/${encodeURIComponent(
        organization,
      )}/${encodeURIComponent(azureProject)}/_apis/wit/workitems?ids=${ids.join(
        ',',
      )}&fields=System.Id,System.Title,System.WorkItemType,System.State,System.AssignedTo,Microsoft.VSTS.Common.Priority&api-version=7.1`;

      const itemsRes = await fetch(batchUrl, {
        headers: { Authorization: `Basic ${basicAuth}` },
      });
      if (!itemsRes.ok) {
        throw new BadRequestException(
          `Azure DevOps batch fetch failed (${itemsRes.status}).`,
        );
      }

      const itemsJson = (await itemsRes.json()) as {
        value?: {
          id: number;
          fields?: Record<string, unknown>;
          _links?: { html?: { href?: string } };
        }[];
      };

      for (const item of itemsJson.value ?? []) {
        const fields = item.fields ?? {};
        const assignedObj = fields['System.AssignedTo'] as
          | { displayName?: string }
          | undefined;
        await this.prisma.azureWorkItem.upsert({
          where: { projectId_externalId: { projectId, externalId: item.id } },
          update: {
            title: fieldString(fields['System.Title'], `Work Item #${item.id}`),
            workItemType: fieldString(fields['System.WorkItemType'], 'Task'),
            state: fieldString(fields['System.State'], 'New'),
            assignedTo: assignedObj?.displayName ?? null,
            priority:
              typeof fields['Microsoft.VSTS.Common.Priority'] === 'number'
                ? (fields['Microsoft.VSTS.Common.Priority'] as number)
                : null,
            url:
              item._links?.html?.href ??
              `https://dev.azure.com/${organization}/${azureProject}/_workitems/edit/${item.id}`,
          },
          create: {
            projectId,
            externalId: item.id,
            title: fieldString(fields['System.Title'], `Work Item #${item.id}`),
            workItemType: fieldString(fields['System.WorkItemType'], 'Task'),
            state: fieldString(fields['System.State'], 'New'),
            assignedTo: assignedObj?.displayName ?? null,
            priority:
              typeof fields['Microsoft.VSTS.Common.Priority'] === 'number'
                ? (fields['Microsoft.VSTS.Common.Priority'] as number)
                : null,
            url:
              item._links?.html?.href ??
              `https://dev.azure.com/${organization}/${azureProject}/_workitems/edit/${item.id}`,
          },
        });
      }
    }

    await this.prisma.azureDevOpsConnection.update({
      where: { projectId },
      data: { lastSyncedAt: new Date(), workItemCount: ids.length },
    });

    return { syncedCount: ids.length, message: null };
  }

  async removeConnection(id: string) {
    const existing = await this.prisma.azureDevOpsConnection.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Azure DevOps connection not found');
    }

    await this.prisma.azureDevOpsConnection.delete({ where: { id } });
    return { deleted: true };
  }
}
