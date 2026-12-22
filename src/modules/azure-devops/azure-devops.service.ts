import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  AzureConnectDto,
  AzureDiscoverDto,
} from './dto/azure-devops.dto.js';

function fieldString(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

@Injectable()
export class AzureDevopsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  private resolvePat(explicitPat?: string | null): string | null {
    const envPat = this.configService.get<string>('integrations.azureDevOpsPat');
    return explicitPat?.trim() || envPat?.trim() || null;
  }

  private authHeaders(pat: string): Record<string, string> {
    const basicAuth = Buffer.from(`:${pat}`).toString('base64');
    return {
      Authorization: `Basic ${basicAuth}`,
      Accept: 'application/json',
      'X-TFS-FedAuthRedirect': 'Suppress',
    };
  }

  private async parseAzureJson<T>(res: Response, context: string): Promise<T> {
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const raw = await res.text();

    if (res.status === 203 || !res.ok || !contentType.includes('application/json') || raw.trimStart().startsWith('<')) {
      throw new BadRequestException(
        `Azure DevOps rejected authentication or returned HTML (${res.status}) while ${context}. Verify the organization name and PAT (leave the PAT input empty to use AZURE_DEVOPS_PAT from .env).`,
      );
    }

    return JSON.parse(raw) as T;
  }

  async listWorkspace() {
    const [connections, workItems, projects, briefs] = await Promise.all([
      this.prisma.azureDevOpsConnection.findMany({
        orderBy: { updatedAt: 'desc' },
        include: {
          project: { select: { id: true, code: true, name: true } },
        },
      }),
      this.prisma.azureWorkItem.findMany({
        take: 250,
        orderBy: [{ updatedAt: 'desc' }],
        include: {
          project: { select: { id: true, code: true, name: true } },
        },
      }),
      this.prisma.project.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true },
      }),
      this.prisma.document.findMany({
        where: { slug: { startsWith: 'azdo-' } },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          title: true,
          slug: true,
          content: true,
          projectId: true,
          updatedAt: true,
        },
      }),
    ]);

    return {
      connections,
      workItems,
      projects,
      briefs,
      hasEnvPat: Boolean(this.configService.get<string>('integrations.azureDevOpsPat')),
      defaultOrganization:
        this.configService.get<string>('integrations.azureDevOpsOrg')?.trim() || '',
    };
  }

  async discoverProjects(dto: AzureDiscoverDto) {
    const activePat = this.resolvePat(dto.pat);
    if (!activePat) {
      throw new BadRequestException(
        'Provide an Azure DevOps PAT or configure AZURE_DEVOPS_PAT on the backend.',
      );
    }

    const org = dto.organization.trim();
    const url = `https://dev.azure.com/${encodeURIComponent(org)}/_apis/projects?api-version=7.1&$top=100`;
    const res = await fetch(url, { headers: this.authHeaders(activePat) });

    const json = await this.parseAzureJson<{
      value?: {
        id: string;
        name: string;
        description?: string;
        state?: string;
        visibility?: string;
      }[];
    }>(res, `listing projects in "${org}"`);

    return {
      organization: org,
      projects: (json.value ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description ?? null,
        state: p.state ?? 'wellFormed',
        visibility: p.visibility ?? 'private',
        url: `https://dev.azure.com/${encodeURIComponent(org)}/${encodeURIComponent(p.name)}`,
      })),
    };
  }

  private async requireHubProject(projectId: string) {
    const found = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true, code: true, name: true },
    });
    if (!found) {
      throw new NotFoundException(
        'Selected Project not found. Every Azure DevOps board must belong to a Project.',
      );
    }
    return found;
  }

  async connectAndSync(userId: string, dto: AzureConnectDto) {
    const activePat = this.resolvePat(dto.pat);
    const organization = dto.organization.trim();
    const azureProject = dto.azureProject.trim();

    const hubProject = await this.requireHubProject(dto.projectId);

    const previousConn = await this.prisma.azureDevOpsConnection.findUnique({
      where: { projectId: hubProject.id },
      select: { organization: true, azureProject: true },
    });

    // If re-pointing an existing Hub Project to a different Azure project, clear stale items first
    if (
      previousConn &&
      (previousConn.organization.toLowerCase() !== organization.toLowerCase() ||
        previousConn.azureProject.toLowerCase() !== azureProject.toLowerCase())
    ) {
      await this.prisma.azureWorkItem.deleteMany({
        where: { projectId: hubProject.id },
      });
    }

    await this.prisma.azureDevOpsConnection.upsert({
      where: { projectId: hubProject.id },
      update: { organization, azureProject },
      create: { projectId: hubProject.id, organization, azureProject },
    });

    if (!activePat) {
      return {
        syncedCount: 0,
        reposCount: 0,
        pipelinesCount: 0,
        iterationsCount: 0,
        projectId: hubProject.id,
        projectCode: hubProject.code,
        projectName: hubProject.name,
        message:
          'Connection saved. Provide an Azure DevOps PAT (or set AZURE_DEVOPS_PAT) to pull work items.',
      };
    }

    const headers = this.authHeaders(activePat);
    const baseProjUrl = `https://dev.azure.com/${encodeURIComponent(
      organization,
    )}/${encodeURIComponent(azureProject)}`;

    const wiqlRes = await fetch(`${baseProjUrl}/_apis/wit/wiql?api-version=7.1`, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query:
          'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.ChangedDate] DESC',
      }),
    });

    const wiqlData = await this.parseAzureJson<{ workItems?: { id: number }[] }>(
      wiqlRes,
      `querying work items in "${organization}/${azureProject}"`,
    );
    const ids = (wiqlData.workItems ?? []).slice(0, 200).map((w) => w.id);

    const typeCounts: Record<string, number> = {};
    const stateCounts: Record<string, number> = {};

    // Fetch batch work items in chunks of 100
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      const batchUrl = `${baseProjUrl}/_apis/wit/workitems?ids=${chunk.join(
        ',',
      )}&fields=System.Id,System.Title,System.WorkItemType,System.State,System.AssignedTo,Microsoft.VSTS.Common.Priority,System.AreaPath,System.IterationPath&api-version=7.1`;

      const itemsRes = await fetch(batchUrl, { headers });
      const itemsJson = await this.parseAzureJson<{
        value?: {
          id: number;
          fields?: Record<string, unknown>;
          _links?: { html?: { href?: string } };
        }[];
      }>(itemsRes, `fetching work item details in "${organization}/${azureProject}"`);

      const upsertInputs = (itemsJson.value ?? []).map((item) => {
        const fields = item.fields ?? {};
        const workItemType = fieldString(fields['System.WorkItemType'], 'Task');
        const state = fieldString(fields['System.State'], 'New');
        typeCounts[workItemType] = (typeCounts[workItemType] ?? 0) + 1;
        stateCounts[state] = (stateCounts[state] ?? 0) + 1;

        const assignedObj = fields['System.AssignedTo'] as
          | { displayName?: string }
          | undefined;
        const itemUrl =
          item._links?.html?.href ??
          `https://dev.azure.com/${encodeURIComponent(organization)}/${encodeURIComponent(azureProject)}/_workitems/edit/${item.id}`;
        const title = fieldString(fields['System.Title'], `Work Item #${item.id}`);
        const priority =
          typeof fields['Microsoft.VSTS.Common.Priority'] === 'number'
            ? (fields['Microsoft.VSTS.Common.Priority'] as number)
            : null;

        return {
          externalId: item.id,
          title,
          workItemType,
          state,
          assignedTo: assignedObj?.displayName ?? null,
          priority,
          url: itemUrl,
        };
      });

      for (let j = 0; j < upsertInputs.length; j += 20) {
        const slice = upsertInputs.slice(j, j + 20);
        await Promise.all(
          slice.map((w) =>
            this.prisma.azureWorkItem.upsert({
              where: {
                projectId_externalId: { projectId: hubProject.id, externalId: w.externalId },
              },
              update: {
                title: w.title,
                workItemType: w.workItemType,
                state: w.state,
                assignedTo: w.assignedTo,
                priority: w.priority,
                url: w.url,
              },
              create: {
                projectId: hubProject.id,
                externalId: w.externalId,
                title: w.title,
                workItemType: w.workItemType,
                state: w.state,
                assignedTo: w.assignedTo,
                priority: w.priority,
                url: w.url,
              },
            }),
          ),
        );
      }
    }

    // Fetch supplementary Azure DevOps metadata: Git repos, Pipelines, Iterations
    const [reposRes, pipelinesRes, iterationsRes] = await Promise.all([
      fetch(`${baseProjUrl}/_apis/git/repositories?api-version=7.1`, { headers }).catch(
        () => null,
      ),
      fetch(`${baseProjUrl}/_apis/pipelines?api-version=7.1`, { headers }).catch(
        () => null,
      ),
      fetch(`${baseProjUrl}/_apis/work/teamsettings/iterations?api-version=7.1`, {
        headers,
      }).catch(() => null),
    ]);

    const reposList =
      reposRes && reposRes.ok
        ? (((await reposRes.json()) as {
            value?: { name: string; defaultBranch?: string; webUrl?: string }[];
          }).value ?? [])
        : [];

    const pipelinesList =
      pipelinesRes && pipelinesRes.ok
        ? (((await pipelinesRes.json()) as {
            value?: { id: number; name: string; folder?: string }[];
          }).value ?? [])
        : [];

    const iterationsList =
      iterationsRes && iterationsRes.ok
        ? (((await iterationsRes.json()) as {
            value?: {
              name: string;
              attributes?: { timeFrame?: string; startDate?: string; finishDate?: string };
            }[];
          }).value ?? [])
        : [];

    // Upsert an Azure DevOps summary document into Documentation
    const briefLines = [
      `# Azure DevOps Summary — ${organization} / ${azureProject}`,
      '',
      `- **Hub Project:** ${hubProject.code} (${hubProject.name})`,
      `- **Synced Work Items:** ${ids.length}`,
      `- **Azure Repositories:** ${reposList.length}`,
      `- **Pipelines:** ${pipelinesList.length}`,
      `- **Sprints / Iterations:** ${iterationsList.length}`,
      '',
      '## Work Items by Type',
      ...(Object.entries(typeCounts).length > 0
        ? Object.entries(typeCounts).map(([t, c]) => `- **${t}:** ${c}`)
        : ['- None synced']),
      '',
      '## Work Items by State',
      ...(Object.entries(stateCounts).length > 0
        ? Object.entries(stateCounts).map(([s, c]) => `- **${s}:** ${c}`)
        : ['- None synced']),
      '',
      '## Azure Git Repositories',
      ...(reposList.length > 0
        ? reposList.map(
            (r) =>
              `- [${r.name}](${r.webUrl ?? '#'}) (default: \`${r.defaultBranch ?? 'main'}\`)`,
          )
        : ['- None accessible']),
      '',
      '## Pipelines',
      ...(pipelinesList.length > 0
        ? pipelinesList.map((p) => `- **${p.name}** (#${p.id})`)
        : ['- None found']),
      '',
      '## Sprints / Iterations',
      ...(iterationsList.length > 0
        ? iterationsList.map(
            (it) =>
              `- **${it.name}** (${it.attributes?.timeFrame ?? 'scheduled'})`,
          )
        : ['- None configured']),
    ];

    const docSlug = `azdo-${organization}-${azureProject}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 120);

    const existingDoc = await this.prisma.document.findUnique({
      where: { slug: docSlug },
    });

    if (existingDoc) {
      await this.prisma.document.update({
        where: { id: existingDoc.id },
        data: {
          content: briefLines.join('\n'),
          version: existingDoc.version + 1,
          projectId: hubProject.id,
        },
      });
    } else {
      await this.prisma.document.create({
        data: {
          title: `Azure DevOps — ${azureProject}`,
          slug: docSlug,
          category: 'INTEGRATION_DOCUMENTATION',
          content: briefLines.join('\n'),
          projectId: hubProject.id,
          authorId: userId,
        },
      });
    }

    await this.prisma.azureDevOpsConnection.update({
      where: { projectId: hubProject.id },
      data: { lastSyncedAt: new Date(), workItemCount: ids.length },
    });

    return {
      syncedCount: ids.length,
      reposCount: reposList.length,
      pipelinesCount: pipelinesList.length,
      iterationsCount: iterationsList.length,
      projectId: hubProject.id,
      projectCode: hubProject.code,
      projectName: hubProject.name,
      message: null,
    };
  }

  async removeConnection(id: string) {
    const existing = await this.prisma.azureDevOpsConnection.findUnique({
      where: { id },
      select: { id: true, projectId: true, organization: true, azureProject: true },
    });
    if (!existing) {
      throw new NotFoundException('Azure DevOps connection not found');
    }

    const docSlug = `azdo-${existing.organization}-${existing.azureProject}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 120);

    const deletedWorkItems = await this.prisma.$transaction(async (tx) => {
      const itemsRes = await tx.azureWorkItem.deleteMany({
        where: { projectId: existing.projectId },
      });
      await tx.document.deleteMany({
        where: { slug: docSlug, projectId: existing.projectId },
      });
      await tx.azureDevOpsConnection.delete({ where: { id } });
      return itemsRes.count;
    });

    return { deleted: true, deletedWorkItems };
  }
}
