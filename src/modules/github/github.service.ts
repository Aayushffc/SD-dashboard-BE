import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import type { ConnectRepoDto } from './dto/github.dto.js';

function parseGitHubOwnerRepo(raw: string): { owner: string; repo: string } | null {
  const cleaned = raw.trim().replace(/\.git$/i, '').replace(/\/+$/, '');
  const urlMatch = cleaned.match(/github\.com\/([^/\s]+)\/([^/\s]+)/i);
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2] };
  }
  const slashMatch = cleaned.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (slashMatch) {
    return { owner: slashMatch[1], repo: slashMatch[2] };
  }
  return null;
}

@Injectable()
export class GithubService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async listWorkspace() {
    const [repositories, workflowRuns, pullRequests, projects] = await Promise.all([
      this.prisma.repositoryConnection.findMany({
        orderBy: [{ lastSyncedAt: 'desc' }, { fullName: 'asc' }],
        include: {
          project: { select: { id: true, code: true, name: true } },
          _count: { select: { workflowRuns: true, pullRequests: true } },
        },
      }),
      this.prisma.gitHubWorkflowRun.findMany({
        take: 40,
        orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          repository: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.gitHubPullRequest.findMany({
        take: 40,
        orderBy: [{ updatedAt: 'desc' }],
        include: {
          repository: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.project.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true },
      }),
    ]);

    return {
      repositories,
      workflowRuns,
      pullRequests,
      projects,
      hasEnvToken: Boolean(this.configService.get<string>('integrations.githubToken')),
    };
  }

  async connectAndSync(userId: string, dto: ConnectRepoDto) {
    const coords = parseGitHubOwnerRepo(dto.repoInput);
    if (!coords) {
      throw new BadRequestException(
        'Use format owner/repo or https://github.com/owner/repo',
      );
    }

    return this.persistGitHubSync(
      coords.owner,
      coords.repo,
      dto.projectId || null,
      dto.token,
      dto.importReadmeToDocs ?? true,
      userId,
    );
  }

  async resync(userId: string, repositoryId: string, token?: string | null) {
    const existing = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: { owner: true, repo: true, projectId: true },
    });
    if (!existing) {
      throw new NotFoundException('Repository connection not found');
    }

    return this.persistGitHubSync(
      existing.owner,
      existing.repo,
      existing.projectId,
      token,
      true,
      userId,
    );
  }

  async remove(repositoryId: string) {
    const existing = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Repository connection not found');
    }

    await this.prisma.repositoryConnection.delete({ where: { id: repositoryId } });
    return { deleted: true };
  }

  private async fetchGitHubSyncPayload(
    owner: string,
    repo: string,
    token?: string | null,
  ) {
    const envToken = this.configService.get<string>('integrations.githubToken');
    const authToken = token?.trim() || envToken?.trim();
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Engineering-Operations-Hub',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    const repoRes = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers,
    });
    if (!repoRes.ok) {
      if (repoRes.status === 404) {
        throw new BadRequestException(
          `Repository ${owner}/${repo} not found (or private without a GitHub token).`,
        );
      }
      throw new BadRequestException(
        `GitHub API error (${repoRes.status}) while loading ${owner}/${repo}.`,
      );
    }

    const repoJson = (await repoRes.json()) as {
      full_name: string;
      default_branch: string;
      html_url: string;
      description: string | null;
      private: boolean;
      stargazers_count: number;
    };

    let readmeContent: string | null = null;
    const readmeRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/readme`,
      { headers: { ...headers, Accept: 'application/vnd.github.raw+json' } },
    );
    if (readmeRes.ok) {
      readmeContent = await readmeRes.text();
    }

    const runsRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/runs?per_page=10`,
      { headers },
    );
    const runsJson = runsRes.ok
      ? ((await runsRes.json()) as {
          workflow_runs?: {
            id: number;
            name?: string;
            head_branch?: string;
            head_sha?: string;
            event?: string;
            status?: string;
            conclusion?: string | null;
            html_url: string;
            run_number?: number;
            run_started_at?: string;
          }[];
        })
      : { workflow_runs: [] };

    const prsRes = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/pulls?state=all&per_page=10`,
      { headers },
    );
    const prsJson = prsRes.ok
      ? ((await prsRes.json()) as {
          number: number;
          title: string;
          state: string;
          html_url: string;
          user?: { login?: string };
          head?: { ref?: string };
          base?: { ref?: string };
        }[])
      : [];

    return {
      repoJson,
      readmeContent,
      runs: runsJson.workflow_runs ?? [],
      prs: Array.isArray(prsJson) ? prsJson : [],
    };
  }

  private async persistGitHubSync(
    owner: string,
    repo: string,
    projectId: string | null,
    token: string | null | undefined,
    importReadmeToDocs: boolean,
    userId: string,
  ) {
    const { repoJson, readmeContent, runs, prs } = await this.fetchGitHubSyncPayload(
      owner,
      repo,
      token,
    );
    const now = new Date();
    const openPrCount = prs.filter((p) => p.state === 'open').length;

    const savedRepo = await this.prisma.repositoryConnection.upsert({
      where: { fullName: repoJson.full_name },
      update: {
        owner,
        repo,
        defaultBranch: repoJson.default_branch,
        url: repoJson.html_url,
        description: repoJson.description,
        isPrivate: repoJson.private,
        starsCount: repoJson.stargazers_count,
        openPrCount,
        ...(readmeContent !== null ? { readmeContent, readmeSyncedAt: now } : {}),
        lastSyncedAt: now,
        ...(projectId !== undefined ? { projectId } : {}),
      },
      create: {
        provider: 'GITHUB',
        owner,
        repo,
        fullName: repoJson.full_name,
        defaultBranch: repoJson.default_branch,
        url: repoJson.html_url,
        description: repoJson.description,
        isPrivate: repoJson.private,
        starsCount: repoJson.stargazers_count,
        openPrCount,
        readmeContent,
        readmeSyncedAt: readmeContent ? now : null,
        lastSyncedAt: now,
        projectId,
      },
    });

    for (const run of runs) {
      await this.prisma.gitHubWorkflowRun.upsert({
        where: {
          repositoryId_githubRunId: {
            repositoryId: savedRepo.id,
            githubRunId: String(run.id),
          },
        },
        update: {
          name: run.name || 'Workflow',
          branch: run.head_branch ?? null,
          commitSha: run.head_sha ? run.head_sha.slice(0, 7) : null,
          event: run.event ?? null,
          status: run.status ?? 'unknown',
          conclusion: run.conclusion ?? null,
          htmlUrl: run.html_url,
          runNumber: run.run_number ?? null,
          startedAt: run.run_started_at ? new Date(run.run_started_at) : null,
        },
        create: {
          repositoryId: savedRepo.id,
          githubRunId: String(run.id),
          name: run.name || 'Workflow',
          branch: run.head_branch ?? null,
          commitSha: run.head_sha ? run.head_sha.slice(0, 7) : null,
          event: run.event ?? null,
          status: run.status ?? 'unknown',
          conclusion: run.conclusion ?? null,
          htmlUrl: run.html_url,
          runNumber: run.run_number ?? null,
          startedAt: run.run_started_at ? new Date(run.run_started_at) : null,
        },
      });
    }

    for (const pr of prs) {
      await this.prisma.gitHubPullRequest.upsert({
        where: {
          repositoryId_prNumber: {
            repositoryId: savedRepo.id,
            prNumber: pr.number,
          },
        },
        update: {
          title: pr.title,
          state: pr.state,
          author: pr.user?.login ?? null,
          sourceBranch: pr.head?.ref ?? null,
          targetBranch: pr.base?.ref ?? null,
          htmlUrl: pr.html_url,
        },
        create: {
          repositoryId: savedRepo.id,
          prNumber: pr.number,
          title: pr.title,
          state: pr.state,
          author: pr.user?.login ?? null,
          sourceBranch: pr.head?.ref ?? null,
          targetBranch: pr.base?.ref ?? null,
          htmlUrl: pr.html_url,
        },
      });
    }

    if (importReadmeToDocs && readmeContent) {
      const docSlug = `readme-${repoJson.full_name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      const existingDoc = await this.prisma.document.findUnique({
        where: { slug: docSlug },
      });
      if (existingDoc) {
        await this.prisma.document.update({
          where: { id: existingDoc.id },
          data: {
            content: readmeContent,
            version: existingDoc.version + 1,
            projectId: savedRepo.projectId,
          },
        });
      } else {
        await this.prisma.document.create({
          data: {
            title: `${repoJson.full_name} — README`,
            slug: docSlug,
            category: 'PRODUCT_OVERVIEW',
            content: readmeContent,
            projectId: savedRepo.projectId,
            authorId: userId,
          },
        });
      }
    }

    return {
      fullName: repoJson.full_name,
      runsCount: runs.length,
      prsCount: prs.length,
    };
  }
}
