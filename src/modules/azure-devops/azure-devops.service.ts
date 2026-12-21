import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  AzureConnectDto,
  AzureDiscoverDto,
  AzureImportAllDto,
} from './dto/azure-devops.dto.js';

export interface AzureImportJobResultItem {
  azureProject: string;
  projectCode: string;
  syncedCount: number;
  reposCount: number;
  pipelinesCount: number;
}

export interface AzureImportJobState {
  jobId: string;
  organization: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  totalProjects: number;
  completedProjects: number;
  currentProject: string | null;
  totalWorkItemsSynced: number;
  results: AzureImportJobResultItem[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

function fieldString(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

function toProjectCode(rawName: string): string {
  const base = rawName
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 20);
  return base || 'AZDO-PROJECT';
}

@Injectable()
export class AzureDevopsService {
  private readonly importJobs = new Map<string, AzureImportJobState>();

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

  private async resolveOrCreateHubProject(params: {
    userId: string;
    projectId?: string | null;
    autoCreateProject: boolean;
    organization: string;
    azureProject: string;
    description?: string | null;
  }) {
    if (params.projectId && params.projectId !== 'AUTO' && !params.autoCreateProject) {
      const found = await this.prisma.project.findUnique({
        where: { id: params.projectId },
        select: { id: true, code: true, name: true },
      });
      if (!found) {
        throw new NotFoundException('Selected Hub Project not found');
      }
      return found;
    }

    // Check if an Azure connection already links this org + project
    const existingConn = await this.prisma.azureDevOpsConnection.findFirst({
      where: {
        organization: { equals: params.organization, mode: 'insensitive' },
        azureProject: { equals: params.azureProject, mode: 'insensitive' },
      },
      include: { project: { select: { id: true, code: true, name: true } } },
    });
    if (existingConn) {
      return existingConn.project;
    }

    const baseCode = toProjectCode(params.azureProject);
    let candidateCode = baseCode;
    let suffix = 2;
    while (
      await this.prisma.project.findUnique({
        where: { code: candidateCode },
        select: { id: true },
      })
    ) {
      const tag = `-${suffix}`;
      candidateCode = `${baseCode.slice(0, Math.max(1, 20 - tag.length))}${tag}`;
      suffix += 1;
    }

    return this.prisma.project.create({
      data: {
        code: candidateCode,
        name: params.azureProject,
        description:
          params.description ||
          `Imported from Azure DevOps (${params.organization}/${params.azureProject}).`,
        status: 'ACTIVE',
        techStack: 'Azure DevOps',
        ownerId: params.userId,
      },
      select: { id: true, code: true, name: true },
    });
  }

  async connectAndSync(userId: string, dto: AzureConnectDto, azureProjectDescription?: string | null) {
    const activePat = this.resolvePat(dto.pat);
    const organization = dto.organization.trim();
    const azureProject = dto.azureProject.trim();

    const hubProject = await this.resolveOrCreateHubProject({
      userId,
      projectId: dto.projectId,
      autoCreateProject: dto.autoCreateProject || !dto.projectId || dto.projectId === 'AUTO',
      organization,
      azureProject,
      description: azureProjectDescription,
    });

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

  async startImportAllJob(userId: string, dto: AzureImportAllDto): Promise<AzureImportJobState> {
    const discovered = await this.discoverProjects({
      organization: dto.organization,
      pat: dto.pat,
    });

    const wantedSet =
      dto.projectNames && dto.projectNames.length > 0
        ? new Set(dto.projectNames.map((n) => n.toLowerCase()))
        : null;

    const targets = wantedSet
      ? discovered.projects.filter((p) => wantedSet.has(p.name.toLowerCase()))
      : discovered.projects;

    if (targets.length === 0) {
      throw new BadRequestException(
        `No matching projects found in organization "${discovered.organization}".`,
      );
    }

    const jobId = randomUUID();
    const job: AzureImportJobState = {
      jobId,
      organization: discovered.organization,
      status: 'RUNNING',
      totalProjects: targets.length,
      completedProjects: 0,
      currentProject: targets[0]?.name ?? null,
      totalWorkItemsSynced: 0,
      results: [],
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };

    this.importJobs.set(jobId, job);

    // Prune older completed jobs if map grows large
    if (this.importJobs.size > 30) {
      const oldestKey = this.importJobs.keys().next().value;
      if (oldestKey && oldestKey !== jobId) {
        this.importJobs.delete(oldestKey);
      }
    }

    void this.runImportJob(userId, job, targets, dto.pat);
    return { ...job };
  }

  getImportJobStatus(jobId: string): AzureImportJobState {
    const job = this.importJobs.get(jobId);
    if (!job) {
      throw new NotFoundException('Azure DevOps import job not found');
    }
    return { ...job, results: [...job.results] };
  }

  private async runImportJob(
    userId: string,
    job: AzureImportJobState,
    targets: { name: string; description: string | null }[],
    pat?: string | null,
  ) {
    try {
      for (const proj of targets) {
        job.currentProject = proj.name;
        const synced = await this.connectAndSync(
          userId,
          {
            projectId: null,
            autoCreateProject: true,
            organization: job.organization,
            azureProject: proj.name,
            pat,
          },
          proj.description,
        );
        job.totalWorkItemsSynced += synced.syncedCount;
        job.completedProjects += 1;
        job.results.push({
          azureProject: proj.name,
          projectCode: synced.projectCode,
          syncedCount: synced.syncedCount,
          reposCount: synced.reposCount,
          pipelinesCount: synced.pipelinesCount,
        });
      }
      job.currentProject = null;
      job.status = 'COMPLETED';
      job.finishedAt = new Date().toISOString();
    } catch (err) {
      job.currentProject = null;
      job.status = 'FAILED';
      job.error =
        err instanceof Error ? err.message : 'Azure DevOps import job failed.';
      job.finishedAt = new Date().toISOString();
    }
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
