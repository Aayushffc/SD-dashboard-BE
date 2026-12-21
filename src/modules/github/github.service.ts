import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma.service.js';
import type { ConnectRepoDto } from './dto/github.dto.js';

const GITHUB_OAUTH_PROVIDER = 'github-oauth';

interface GitHubStatePayload {
  sub: string;
  purpose: 'github-oauth';
}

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
    private readonly jwtService: JwtService,
  ) {}

  private getOAuthConfig() {
    const clientId =
      this.configService.get<string>('integrations.githubClientId')?.trim() || '';
    const clientSecret =
      this.configService.get<string>('integrations.githubClientSecret')?.trim() || '';
    const redirectUri =
      this.configService.get<string>('integrations.githubOAuthRedirectUri')?.trim() ||
      'http://localhost:4000/api/github/oauth/callback';
    const frontendUrl =
      this.configService.get<string>('frontendUrl') || 'http://localhost:3000';
    return {
      clientId,
      clientSecret,
      redirectUri,
      frontendUrl,
      configured: Boolean(clientId && clientSecret),
    };
  }

  async getOAuthStatus(userId: string) {
    const cfg = this.getOAuthConfig();
    const account = await this.prisma.account.findFirst({
      where: {
        userId,
        provider: { in: [GITHUB_OAUTH_PROVIDER, 'github'] },
        access_token: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      select: { session_state: true, access_token: true },
    });

    return {
      oauthConfigured: cfg.configured,
      connected: Boolean(account?.access_token),
      githubUsername: account?.session_state ?? null,
      callbackUrl: cfg.redirectUri,
    };
  }

  async createOAuthAuthorizeUrl(userId: string): Promise<{ url: string }> {
    const cfg = this.getOAuthConfig();
    if (!cfg.configured) {
      throw new BadRequestException(
        'GitHub OAuth is not configured on the backend. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.',
      );
    }

    const secret = this.configService.get<string>('auth.jwtSecret');
    const state = await this.jwtService.signAsync(
      { sub: userId, purpose: 'github-oauth' } satisfies GitHubStatePayload,
      { secret, expiresIn: '10m' },
    );

    const params = new URLSearchParams({
      client_id: cfg.clientId,
      redirect_uri: cfg.redirectUri,
      scope: 'repo read:org read:user',
      state,
    });

    return {
      url: `https://github.com/login/oauth/authorize?${params.toString()}`,
    };
  }

  async handleOAuthCallback(
    code: string | undefined,
    state: string | undefined,
    errorParam: string | undefined,
  ): Promise<string> {
    const cfg = this.getOAuthConfig();
    const baseRedirect = `${cfg.frontendUrl}/github`;

    if (errorParam) {
      return `${baseRedirect}?github_error=${encodeURIComponent(errorParam)}`;
    }

    if (!code || !state) {
      return `${baseRedirect}?github_error=${encodeURIComponent('Missing OAuth code or state')}`;
    }

    const secret = this.configService.get<string>('auth.jwtSecret');
    let payload: GitHubStatePayload;
    try {
      payload = await this.jwtService.verifyAsync<GitHubStatePayload>(state, {
        secret,
      });
      if (payload.purpose !== 'github-oauth' || !payload.sub) {
        throw new Error('Invalid OAuth state');
      }
    } catch {
      return `${baseRedirect}?github_error=${encodeURIComponent('Expired or invalid OAuth state')}`;
    }

    const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        code,
        redirect_uri: cfg.redirectUri,
      }),
    });

    if (!tokenRes.ok) {
      return `${baseRedirect}?github_error=${encodeURIComponent('GitHub token exchange failed')}`;
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      token_type?: string;
      scope?: string;
      error_description?: string;
    };

    if (!tokenJson.access_token) {
      return `${baseRedirect}?github_error=${encodeURIComponent(
        tokenJson.error_description ?? 'No access token returned by GitHub',
      )}`;
    }

    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${tokenJson.access_token}`,
        'User-Agent': 'Engineering-Operations-Hub',
      },
    });

    if (!userRes.ok) {
      return `${baseRedirect}?github_error=${encodeURIComponent('Failed to fetch GitHub user profile')}`;
    }

    const ghUser = (await userRes.json()) as { id: number; login: string };

    await this.prisma.account.upsert({
      where: {
        provider_providerAccountId: {
          provider: GITHUB_OAUTH_PROVIDER,
          providerAccountId: String(ghUser.id),
        },
      },
      update: {
        userId: payload.sub,
        access_token: tokenJson.access_token,
        token_type: tokenJson.token_type ?? 'bearer',
        scope: tokenJson.scope ?? 'repo read:org read:user',
        session_state: ghUser.login,
      },
      create: {
        userId: payload.sub,
        type: 'oauth',
        provider: GITHUB_OAUTH_PROVIDER,
        providerAccountId: String(ghUser.id),
        access_token: tokenJson.access_token,
        token_type: tokenJson.token_type ?? 'bearer',
        scope: tokenJson.scope ?? 'repo read:org read:user',
        session_state: ghUser.login,
      },
    });

    return `${baseRedirect}?github=connected`;
  }

  async disconnectOAuth(userId: string) {
    await this.prisma.account.deleteMany({
      where: { userId, provider: GITHUB_OAUTH_PROVIDER },
    });
    return { disconnected: true };
  }

  async listAccessibleRepos(userId: string) {
    const token = await this.resolveUserGitHubToken(userId, null);
    if (!token) {
      throw new BadRequestException(
        'Connect your GitHub account via OAuth first to browse your repositories.',
      );
    }

    const res = await fetch(
      'https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=60',
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'User-Agent': 'Engineering-Operations-Hub',
        },
      },
    );

    if (!res.ok) {
      throw new BadRequestException(
        `GitHub API error (${res.status}) while listing repositories. Try reconnecting GitHub OAuth.`,
      );
    }

    const repos = (await res.json()) as {
      id: number;
      full_name: string;
      name: string;
      description: string | null;
      private: boolean;
      default_branch: string;
      html_url: string;
      owner?: { login?: string };
    }[];

    return repos.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      owner: r.owner?.login ?? r.full_name.split('/')[0] ?? '',
      name: r.name,
      description: r.description,
      isPrivate: r.private,
      defaultBranch: r.default_branch,
      url: r.html_url,
    }));
  }

  async listWorkspace(userId: string) {
    const [repositories, workflowRuns, pullRequests, projects, oauthStatus] =
      await Promise.all([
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
        this.getOAuthStatus(userId),
      ]);

    return {
      repositories,
      workflowRuns,
      pullRequests,
      projects,
      oauthStatus,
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

  private async resolveUserGitHubToken(
    userId: string,
    explicitToken?: string | null,
  ): Promise<string | null> {
    if (explicitToken?.trim()) {
      return explicitToken.trim();
    }

    const oauthAccount = await this.prisma.account.findFirst({
      where: {
        userId,
        provider: { in: [GITHUB_OAUTH_PROVIDER, 'github'] },
        access_token: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      select: { access_token: true },
    });
    if (oauthAccount?.access_token) {
      return oauthAccount.access_token;
    }

    const envToken = this.configService.get<string>('integrations.githubToken');
    return envToken?.trim() || null;
  }

  private async fetchGitHubSyncPayload(
    userId: string,
    owner: string,
    repo: string,
    explicitToken?: string | null,
  ) {
    const authToken = await this.resolveUserGitHubToken(userId, explicitToken);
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
          authToken
            ? `Repository ${owner}/${repo} not found or your GitHub OAuth app lacks organization approval for "${owner}".`
            : `Repository ${owner}/${repo} not found (or private — connect GitHub OAuth first).`,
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
    explicitToken: string | null | undefined,
    importReadmeToDocs: boolean,
    userId: string,
  ) {
    const { repoJson, readmeContent, runs, prs } = await this.fetchGitHubSyncPayload(
      userId,
      owner,
      repo,
      explicitToken,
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
