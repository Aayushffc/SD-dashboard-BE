import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { DocumentCategory } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  ConnectRepoDto,
  DispatchWorkflowDto,
  ImportDocsDto,
} from './dto/github.dto.js';

const GITHUB_OAUTH_PROVIDER = 'github-oauth';
const GITHUB_PAT_PROVIDER = 'github-pat';
const GITHUB_HEADERS_BASE: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'Engineering-Operations-Hub',
};

interface GitHubStatePayload {
  sub: string;
  purpose: 'github-oauth';
}

export interface WorkflowDispatchInputDef {
  name: string;
  description?: string;
  required?: boolean;
  default?: string;
  type?: string;
  options?: string[];
}

export interface RepoTreeSummary {
  docFiles: { path: string; size: number }[];
  workflowFiles: string[];
  techSignals: string[];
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

function inferDocumentCategory(filePath: string): DocumentCategory {
  const lower = filePath.toLowerCase();
  if (lower.includes('arch')) return 'PLATFORM_ARCHITECTURE';
  if (lower.includes('api')) return 'API_DOCUMENTATION';
  if (lower.includes('database') || lower.includes('schema') || lower.includes('db')) {
    return 'DATABASE_DESIGN';
  }
  if (lower.includes('security') || lower.includes('auth')) return 'SECURITY_ARCHITECTURE';
  if (lower.includes('deploy') || lower.includes('infra') || lower.includes('release')) {
    return 'DEPLOYMENT_DOCUMENTATION';
  }
  if (lower.includes('stack') || lower.includes('tech')) return 'TECHNOLOGY_STACK';
  if (lower.includes('integrat')) return 'INTEGRATION_DOCUMENTATION';
  if (lower.includes('guide') || lower.includes('contributing') || lower.includes('dev')) {
    return 'DEVELOPMENT_GUIDELINES';
  }
  if (lower.includes('module')) return 'MODULE_SPECIFICATIONS';
  return 'PRODUCT_OVERVIEW';
}

function parseWorkflowDispatchMetadata(yamlContent: string): {
  supportsDispatch: boolean;
  inputs: WorkflowDispatchInputDef[];
} {
  const supportsDispatch = /^\s*workflow_dispatch\s*:/m.test(yamlContent);
  if (!supportsDispatch) {
    return { supportsDispatch: false, inputs: [] };
  }

  const lines = yamlContent.split(/\r?\n/);
  const dispatchIdx = lines.findIndex((l) => /^\s*workflow_dispatch\s*:/.test(l));
  if (dispatchIdx === -1) {
    return { supportsDispatch: true, inputs: [] };
  }

  const dispatchIndent = lines[dispatchIdx].search(/\S/);
  let inputsIndent = -1;
  let currentInput: WorkflowDispatchInputDef | null = null;
  let currentInputIndent = -1;
  let inOptions = false;
  const inputs: WorkflowDispatchInputDef[] = [];

  for (let i = dispatchIdx + 1; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = rawLine.search(/\S/);
    if (indent <= dispatchIndent) break;

    if (inputsIndent === -1) {
      if (/^inputs\s*:/.test(trimmed)) {
        inputsIndent = indent;
      }
      continue;
    }

    if (indent <= inputsIndent) break;

    if (currentInputIndent === -1 || indent === currentInputIndent) {
      const nameMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:/);
      if (nameMatch) {
        if (currentInput) inputs.push(currentInput);
        currentInputIndent = indent;
        currentInput = { name: nameMatch[1] };
        inOptions = false;
      }
      continue;
    }

    if (currentInput && indent > currentInputIndent) {
      if (inOptions && trimmed.startsWith('- ')) {
        currentInput.options = [
          ...(currentInput.options ?? []),
          trimmed.slice(2).trim().replace(/^['"]|['"]$/g, ''),
        ];
        continue;
      }
      inOptions = false;

      const kvMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kvMatch) continue;
      const [, key, rawVal] = kvMatch;
      const cleanVal = rawVal.trim().replace(/^['"]|['"]$/g, '');

      if (key === 'description' && cleanVal) currentInput.description = cleanVal;
      else if (key === 'default' && cleanVal) currentInput.default = cleanVal;
      else if (key === 'required') currentInput.required = cleanVal === 'true';
      else if (key === 'type' && cleanVal) currentInput.type = cleanVal;
      else if (key === 'options') {
        inOptions = true;
        currentInput.options = [];
      }
    }
  }

  if (currentInput) inputs.push(currentInput);
  return { supportsDispatch: true, inputs };
}

function classifyRepoTree(
  tree: { path: string; type: string; size?: number }[],
): RepoTreeSummary {
  const docFiles: { path: string; size: number }[] = [];
  const workflowFiles: string[] = [];
  const techSignalSet = new Set<string>();

  const interestingRoots = new Set([
    'package.json',
    'tsconfig.json',
    'dockerfile',
    'docker-compose.yml',
    'docker-compose.yaml',
    'prisma/schema.prisma',
    'nest-cli.json',
    'render.yaml',
    'vercel.json',
    'pyproject.toml',
    'requirements.txt',
    'go.mod',
    'cargo.toml',
    'pom.xml',
  ]);

  for (const item of tree) {
    if (item.type !== 'blob') continue;
    const p = item.path;
    const lower = p.toLowerCase();

    if (
      (lower.startsWith('docs/') ||
        lower.startsWith('doc/') ||
        /^[^/]+\.(md|mdx)$/i.test(p)) &&
      /\.(md|mdx)$/i.test(lower)
    ) {
      docFiles.push({ path: p, size: item.size ?? 0 });
    }

    if (/^\.github\/workflows\/[^/]+\.(yml|yaml)$/i.test(p)) {
      workflowFiles.push(p);
    }

    if (interestingRoots.has(lower) || lower.endsWith('/package.json')) {
      techSignalSet.add(p);
    }
  }

  docFiles.sort((a, b) => a.path.localeCompare(b.path));
  workflowFiles.sort();

  return {
    docFiles: docFiles.slice(0, 40),
    workflowFiles,
    techSignals: Array.from(techSignalSet).sort().slice(0, 20),
  };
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

  private async getTokenCandidates(
    userId: string,
    explicitToken?: string | null,
  ): Promise<{ source: string; token: string }[]> {
    const candidates: { source: string; token: string }[] = [];
    const seen = new Set<string>();

    const push = (source: string, token?: string | null) => {
      const trimmed = token?.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        candidates.push({ source, token: trimmed });
      }
    };

    push('explicit-pat', explicitToken);

    const accounts = await this.prisma.account.findMany({
      where: {
        userId,
        provider: { in: [GITHUB_OAUTH_PROVIDER, 'github', GITHUB_PAT_PROVIDER] },
        access_token: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      select: { provider: true, access_token: true },
    });

    const oauthAcc = accounts.find(
      (a) => a.provider === GITHUB_OAUTH_PROVIDER || a.provider === 'github',
    );
    const patAcc = accounts.find((a) => a.provider === GITHUB_PAT_PROVIDER);

    push('oauth', oauthAcc?.access_token);
    push('saved-pat', patAcc?.access_token);
    push('env-token', this.configService.get<string>('integrations.githubToken'));

    return candidates;
  }

  private async fetchWithTokenFallback(
    userId: string,
    url: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      explicitToken?: string | null;
    } = {},
  ): Promise<{ response: Response; tokenUsed: string | null }> {
    const candidates = await this.getTokenCandidates(userId, options.explicitToken);
    if (candidates.length === 0) {
      const response = await fetch(url, {
        method: options.method ?? 'GET',
        headers: { ...GITHUB_HEADERS_BASE, ...options.headers },
        body: options.body,
      });
      return { response, tokenUsed: null };
    }

    let lastResponse: Response | null = null;
    let lastToken: string | null = null;

    for (const candidate of candidates) {
      const response = await fetch(url, {
        method: options.method ?? 'GET',
        headers: {
          ...GITHUB_HEADERS_BASE,
          ...options.headers,
          Authorization: `Bearer ${candidate.token}`,
        },
        body: options.body,
      });
      lastResponse = response;
      lastToken = candidate.token;

      if (response.ok) {
        return { response, tokenUsed: candidate.token };
      }

      if (response.status !== 401 && response.status !== 403 && response.status !== 404) {
        return { response, tokenUsed: candidate.token };
      }
    }

    return { response: lastResponse as Response, tokenUsed: lastToken };
  }

  private async buildGitHubErrorMessage(
    res: Response,
    context: string,
    owner: string,
    hadToken: boolean,
  ): Promise<string> {
    let ghMessage = '';
    try {
      const json = (await res.json()) as { message?: string };
      if (json.message) ghMessage = json.message;
    } catch {
      // ignore non-JSON body
    }

    const ssoHeader = res.headers.get('x-github-sso');

    if (res.status === 403) {
      if (ssoHeader) {
        return `GitHub SSO authorization required for "${owner}". Authorize your token for SSO or save a PAT authorized for "${owner}".`;
      }
      if (ghMessage.toLowerCase().includes('oauth app')) {
        return `Organization "${owner}" restricts unapproved OAuth Apps (${ghMessage}). Ask an "${owner}" admin to approve this OAuth App, or save a Personal Access Token (PAT) fallback below.`;
      }
      return `GitHub 403 (${context}): ${ghMessage || `Access denied for "${owner}".`} If "${owner}" blocks third-party OAuth apps without Org Admin approval, save a Personal Access Token (PAT) fallback under GitHub Connection.`;
    }

    if (res.status === 404) {
      return hadToken
        ? `Repository not found during ${context}, or "${owner}" blocks OAuth App access (404). Request Org Admin approval or save a PAT fallback below.`
        : `Repository not found during ${context} (or private — connect GitHub OAuth or save a PAT below).`;
    }

    return `GitHub API error (${res.status}) during ${context}${ghMessage ? `: ${ghMessage}` : '.'}`;
  }

  async getOAuthStatus(userId: string) {
    const cfg = this.getOAuthConfig();
    const accounts = await this.prisma.account.findMany({
      where: {
        userId,
        provider: { in: [GITHUB_OAUTH_PROVIDER, 'github', GITHUB_PAT_PROVIDER] },
        access_token: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      select: { provider: true, session_state: true, access_token: true },
    });

    const oauthAccount = accounts.find(
      (a) => a.provider === GITHUB_OAUTH_PROVIDER || a.provider === 'github',
    );
    const patAccount = accounts.find((a) => a.provider === GITHUB_PAT_PROVIDER);

    return {
      oauthConfigured: cfg.configured,
      connected: Boolean(oauthAccount?.access_token),
      githubUsername: oauthAccount?.session_state ?? null,
      patConfigured: Boolean(patAccount?.access_token),
      patUsername: patAccount?.session_state ?? null,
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
      scope: 'repo workflow read:org read:user',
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
        ...GITHUB_HEADERS_BASE,
        Authorization: `Bearer ${tokenJson.access_token}`,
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
        scope: tokenJson.scope ?? 'repo workflow read:org read:user',
        session_state: ghUser.login,
      },
      create: {
        userId: payload.sub,
        type: 'oauth',
        provider: GITHUB_OAUTH_PROVIDER,
        providerAccountId: String(ghUser.id),
        access_token: tokenJson.access_token,
        token_type: tokenJson.token_type ?? 'bearer',
        scope: tokenJson.scope ?? 'repo workflow read:org read:user',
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

  async savePatToken(userId: string, token: string) {
    const trimmed = token.trim();
    const userRes = await fetch('https://api.github.com/user', {
      headers: {
        ...GITHUB_HEADERS_BASE,
        Authorization: `Bearer ${trimmed}`,
      },
    });

    if (!userRes.ok) {
      throw new BadRequestException(
        `GitHub rejected that token (${userRes.status}). Verify it is valid and not expired.`,
      );
    }

    const ghUser = (await userRes.json()) as { id: number; login: string };
    const scopes = userRes.headers.get('x-oauth-scopes') ?? 'pat';

    await this.prisma.account.deleteMany({
      where: { userId, provider: GITHUB_PAT_PROVIDER },
    });

    await this.prisma.account.create({
      data: {
        userId,
        type: 'token',
        provider: GITHUB_PAT_PROVIDER,
        providerAccountId: `${userId}-${ghUser.id}`,
        access_token: trimmed,
        token_type: 'bearer',
        scope: scopes,
        session_state: ghUser.login,
      },
    });

    return { saved: true, githubUsername: ghUser.login };
  }

  async clearPatToken(userId: string) {
    await this.prisma.account.deleteMany({
      where: { userId, provider: GITHUB_PAT_PROVIDER },
    });
    return { cleared: true };
  }

  async listAccessibleRepos(userId: string) {
    const candidates = await this.getTokenCandidates(userId);
    if (candidates.length === 0) {
      throw new BadRequestException(
        'Connect your GitHub account via OAuth or save a PAT first to browse your repositories.',
      );
    }

    const repoMap = new Map<
      number,
      {
        id: number;
        fullName: string;
        owner: string;
        name: string;
        description: string | null;
        isPrivate: boolean;
        defaultBranch: string;
        url: string;
      }
    >();

    for (const candidate of candidates) {
      const res = await fetch(
        'https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=80',
        {
          headers: {
            ...GITHUB_HEADERS_BASE,
            Authorization: `Bearer ${candidate.token}`,
          },
        },
      );
      if (!res.ok) continue;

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

      for (const r of repos) {
        if (!repoMap.has(r.id)) {
          repoMap.set(r.id, {
            id: r.id,
            fullName: r.full_name,
            owner: r.owner?.login ?? r.full_name.split('/')[0] ?? '',
            name: r.name,
            description: r.description,
            isPrivate: r.private,
            defaultBranch: r.default_branch,
            url: r.html_url,
          });
        }
      }
    }

    if (repoMap.size === 0) {
      throw new BadRequestException(
        'Unable to list repositories from GitHub. Try reconnecting GitHub OAuth or saving a PAT.',
      );
    }

    return Array.from(repoMap.values());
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
      dto.autoCreateProject ?? false,
      dto.token,
      dto.importReadmeToDocs ?? true,
      userId,
    );
  }

  async resync(userId: string, repositoryId: string, token?: string | null) {
    const existing = await this.getRepositoryOrThrow(repositoryId);

    return this.persistGitHubSync(
      existing.owner,
      existing.repo,
      existing.projectId,
      false,
      token,
      true,
      userId,
    );
  }

  async remove(repositoryId: string) {
    await this.getRepositoryOrThrow(repositoryId);
    await this.prisma.repositoryConnection.delete({ where: { id: repositoryId } });
    return { deleted: true };
  }

  async getRepoDetails(userId: string, repositoryId: string) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const base = `https://api.github.com/repos/${repo.owner}/${repo.repo}`;

    const [workflowsAttempt, branchesAttempt, treeSummary] = await Promise.all([
      this.fetchWithTokenFallback(userId, `${base}/actions/workflows?per_page=30`),
      this.fetchWithTokenFallback(userId, `${base}/branches?per_page=30`),
      this.fetchRepoTreeSummary(userId, repo.owner, repo.repo, repo.defaultBranch),
    ]);

    if (!workflowsAttempt.response.ok && workflowsAttempt.response.status === 403) {
      const msg = await this.buildGitHubErrorMessage(
        workflowsAttempt.response,
        `loading workflows for ${repo.fullName}`,
        repo.owner,
        Boolean(workflowsAttempt.tokenUsed),
      );
      throw new BadRequestException(msg);
    }

    const workflowsRaw = workflowsAttempt.response.ok
      ? ((await workflowsAttempt.response.json()) as {
          workflows?: {
            id: number;
            name: string;
            path: string;
            state: string;
            html_url: string;
          }[];
        })
      : { workflows: [] };

    const workflowsWithDispatch = await Promise.all(
      (workflowsRaw.workflows ?? []).slice(0, 20).map(async (wf) => {
        let dispatch = { supportsDispatch: false, inputs: [] as WorkflowDispatchInputDef[] };
        if (wf.path) {
          const rawYaml = await this.fetchRawRepoFile(
            userId,
            repo.owner,
            repo.repo,
            wf.path,
            workflowsAttempt.tokenUsed,
          );
          if (rawYaml) {
            dispatch = parseWorkflowDispatchMetadata(rawYaml);
          }
        }
        return {
          id: wf.id,
          name: wf.name,
          path: wf.path,
          state: wf.state,
          htmlUrl: wf.html_url,
          supportsDispatch: dispatch.supportsDispatch,
          inputs: dispatch.inputs,
        };
      }),
    );

    const branchesRaw = branchesAttempt.response.ok
      ? ((await branchesAttempt.response.json()) as { name: string }[])
      : [];

    const branches = Array.isArray(branchesRaw)
      ? branchesRaw.map((b) => b.name)
      : [repo.defaultBranch];

    return {
      repository: {
        id: repo.id,
        fullName: repo.fullName,
        defaultBranch: repo.defaultBranch,
        url: repo.url,
      },
      workflows: workflowsWithDispatch,
      branches: branches.length > 0 ? branches : [repo.defaultBranch],
      docFiles: treeSummary.docFiles,
      workflowFiles: treeSummary.workflowFiles,
      techSignals: treeSummary.techSignals,
    };
  }

  async getRepoFileContent(userId: string, repositoryId: string, filePath: string) {
    const cleanPath = filePath.trim().replace(/^\/+/, '');
    if (!cleanPath || cleanPath.includes('..')) {
      throw new BadRequestException('Invalid repository file path');
    }

    const repo = await this.getRepositoryOrThrow(repositoryId);
    const content = await this.fetchRawRepoFile(
      userId,
      repo.owner,
      repo.repo,
      cleanPath,
    );

    if (content === null) {
      throw new NotFoundException(`File "${cleanPath}" not found in ${repo.fullName}`);
    }

    return {
      path: cleanPath,
      content:
        content.length > 200_000
          ? `${content.slice(0, 200_000)}\n\n... [truncated]`
          : content,
    };
  }

  async importRepoDocs(userId: string, repositoryId: string, dto: ImportDocsDto) {
    const repo = await this.getRepositoryOrThrow(repositoryId);

    let targetPaths = dto.paths?.filter((p) => !p.includes('..')) ?? [];
    if (targetPaths.length === 0) {
      const tree = await this.fetchRepoTreeSummary(
        userId,
        repo.owner,
        repo.repo,
        repo.defaultBranch,
        dto.token,
      );
      targetPaths = tree.docFiles.map((d) => d.path).slice(0, 15);
    }

    const importedTitles: string[] = [];
    for (const filePath of targetPaths) {
      const content = await this.fetchRawRepoFile(
        userId,
        repo.owner,
        repo.repo,
        filePath,
        dto.token,
      );
      if (!content) continue;

      const title = await this.upsertRepoDocument({
        fullName: repo.fullName,
        filePath,
        content,
        projectId: repo.projectId,
        authorId: userId,
      });
      importedTitles.push(title);
    }

    return {
      importedCount: importedTitles.length,
      titles: importedTitles,
    };
  }

  async dispatchWorkflow(
    userId: string,
    repositoryId: string,
    workflowId: string,
    dto: DispatchWorkflowDto,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const url = `https://api.github.com/repos/${repo.owner}/${repo.repo}/actions/workflows/${encodeURIComponent(workflowId)}/dispatches`;

    const { response, tokenUsed } = await this.fetchWithTokenFallback(userId, url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: dto.ref,
        ...(dto.inputs && Object.keys(dto.inputs).length > 0
          ? { inputs: dto.inputs }
          : {}),
      }),
    });

    if (!response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        response,
        `dispatching workflow ${workflowId} on ${repo.fullName}`,
        repo.owner,
        Boolean(tokenUsed),
      );
      throw new BadRequestException(msg);
    }

    return {
      dispatched: true,
      workflowId,
      ref: dto.ref,
      fullName: repo.fullName,
    };
  }

  async rerunWorkflowRun(
    userId: string,
    repositoryId: string,
    githubRunId: string,
    failedOnly: boolean,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const action = failedOnly ? 'rerun-failed-jobs' : 'rerun';
    const url = `https://api.github.com/repos/${repo.owner}/${repo.repo}/actions/runs/${encodeURIComponent(githubRunId)}/${action}`;

    const { response, tokenUsed } = await this.fetchWithTokenFallback(userId, url, {
      method: 'POST',
    });

    if (!response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        response,
        `${action} for run #${githubRunId}`,
        repo.owner,
        Boolean(tokenUsed),
      );
      throw new BadRequestException(msg);
    }

    return {
      rerun: true,
      failedOnly,
      githubRunId,
      fullName: repo.fullName,
    };
  }

  private async getRepositoryOrThrow(repositoryId: string) {
    const existing = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
    });
    if (!existing) {
      throw new NotFoundException('Repository connection not found');
    }
    return existing;
  }

  private async fetchRawRepoFile(
    userId: string,
    owner: string,
    repo: string,
    filePath: string,
    explicitToken?: string | null,
  ): Promise<string | null> {
    const encoded = filePath
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');

    const { response } = await this.fetchWithTokenFallback(
      userId,
      `https://api.github.com/repos/${owner}/${repo}/contents/${encoded}`,
      {
        headers: { Accept: 'application/vnd.github.raw+json' },
        explicitToken,
      },
    );

    if (!response.ok) return null;
    return response.text();
  }

  private async fetchRepoTreeSummary(
    userId: string,
    owner: string,
    repo: string,
    branch: string,
    explicitToken?: string | null,
  ): Promise<RepoTreeSummary> {
    const { response } = await this.fetchWithTokenFallback(
      userId,
      `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`,
      { explicitToken },
    );

    if (!response.ok) {
      return { docFiles: [], workflowFiles: [], techSignals: [] };
    }

    const json = (await response.json()) as {
      tree?: { path: string; type: string; size?: number }[];
    };

    return classifyRepoTree(json.tree ?? []);
  }

  private async upsertRepoDocument(params: {
    fullName: string;
    filePath: string;
    content: string;
    projectId: string | null;
    authorId: string;
  }): Promise<string> {
    const cleanPath = params.filePath.replace(/^\/+/, '');
    const isRootReadme = cleanPath.toLowerCase() === 'readme.md';
    const docSlug = isRootReadme
      ? `readme-${params.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
      : `ghdoc-${params.fullName.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${cleanPath
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')}`.slice(0, 120);

    const title = isRootReadme
      ? `${params.fullName} — README`
      : `${params.fullName} — ${cleanPath}`;

    const category = isRootReadme
      ? 'PRODUCT_OVERVIEW'
      : inferDocumentCategory(cleanPath);

    const existingDoc = await this.prisma.document.findUnique({
      where: { slug: docSlug },
    });

    if (existingDoc) {
      await this.prisma.document.update({
        where: { id: existingDoc.id },
        data: {
          title,
          content: params.content,
          category,
          version: existingDoc.version + 1,
          projectId: params.projectId,
        },
      });
    } else {
      await this.prisma.document.create({
        data: {
          title,
          slug: docSlug,
          category,
          content: params.content,
          projectId: params.projectId,
          authorId: params.authorId,
        },
      });
    }

    return title;
  }

  private async fetchGitHubSyncPayload(
    userId: string,
    owner: string,
    repo: string,
    explicitToken?: string | null,
  ) {
    const repoAttempt = await this.fetchWithTokenFallback(
      userId,
      `https://api.github.com/repos/${owner}/${repo}`,
      { explicitToken },
    );

    if (!repoAttempt.response.ok) {
      const errMessage = await this.buildGitHubErrorMessage(
        repoAttempt.response,
        `loading ${owner}/${repo}`,
        owner,
        Boolean(repoAttempt.tokenUsed),
      );
      throw new BadRequestException(errMessage);
    }

    const effectiveToken = explicitToken ?? repoAttempt.tokenUsed;
    const repoJson = (await repoAttempt.response.json()) as {
      full_name: string;
      default_branch: string;
      html_url: string;
      description: string | null;
      private: boolean;
      stargazers_count: number;
    };

    const [readmeAttempt, runsAttempt, prsAttempt, treeSummary] = await Promise.all([
      this.fetchWithTokenFallback(
        userId,
        `https://api.github.com/repos/${owner}/${repo}/readme`,
        {
          headers: { Accept: 'application/vnd.github.raw+json' },
          explicitToken: effectiveToken,
        },
      ),
      this.fetchWithTokenFallback(
        userId,
        `https://api.github.com/repos/${owner}/${repo}/actions/runs?per_page=15`,
        { explicitToken: effectiveToken },
      ),
      this.fetchWithTokenFallback(
        userId,
        `https://api.github.com/repos/${owner}/${repo}/pulls?state=all&per_page=15`,
        { explicitToken: effectiveToken },
      ),
      this.fetchRepoTreeSummary(
        userId,
        owner,
        repo,
        repoJson.default_branch,
        effectiveToken,
      ),
    ]);

    const readmeContent = readmeAttempt.response.ok
      ? await readmeAttempt.response.text()
      : null;

    const runsJson = runsAttempt.response.ok
      ? ((await runsAttempt.response.json()) as {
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

    const prsJson = prsAttempt.response.ok
      ? ((await prsAttempt.response.json()) as {
          number: number;
          title: string;
          state: string;
          html_url: string;
          user?: { login?: string };
          head?: { ref?: string };
          base?: { ref?: string };
        }[])
      : [];

    const docsFolderFiles = treeSummary.docFiles
      .filter((d) => d.path.toLowerCase() !== 'readme.md')
      .slice(0, 10);

    const extraDocs = await Promise.all(
      docsFolderFiles.map(async (d) => ({
        path: d.path,
        content: await this.fetchRawRepoFile(
          userId,
          owner,
          repo,
          d.path,
          effectiveToken,
        ),
      })),
    );

    return {
      repoJson,
      readmeContent,
      extraDocs: extraDocs.filter(
        (d): d is { path: string; content: string } => Boolean(d.content),
      ),
      runs: runsJson.workflow_runs ?? [],
      prs: Array.isArray(prsJson) ? prsJson : [],
    };
  }

  private async resolveOrCreateRepoHubProject(params: {
    userId: string;
    fullName: string;
    repoName: string;
    description: string | null;
    requestedProjectId: string | null;
    autoCreateProject: boolean;
  }): Promise<{ id: string; code: string; name: string } | null> {
    if (params.requestedProjectId && params.requestedProjectId !== 'AUTO') {
      return this.prisma.project.findUnique({
        where: { id: params.requestedProjectId },
        select: { id: true, code: true, name: true },
      });
    }

    if (!params.autoCreateProject && params.requestedProjectId !== 'AUTO') {
      return null;
    }

    // Reuse existing Hub Project if this repo was already linked to one
    const existingRepo = await this.prisma.repositoryConnection.findUnique({
      where: { fullName: params.fullName },
      include: { project: { select: { id: true, code: true, name: true } } },
    });
    if (existingRepo?.project) {
      return existingRepo.project;
    }

    const baseCode =
      params.repoName
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 20) || 'GH-REPO';

    const existingByCode = await this.prisma.project.findUnique({
      where: { code: baseCode },
      select: { id: true, code: true, name: true },
    });
    if (existingByCode && existingByCode.name.toLowerCase() === params.repoName.toLowerCase()) {
      return existingByCode;
    }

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
        name: params.repoName,
        description:
          params.description || `Hub project created from GitHub repository ${params.fullName}.`,
        status: 'ACTIVE',
        techStack: 'GitHub',
        ownerId: params.userId,
      },
      select: { id: true, code: true, name: true },
    });
  }

  private async persistGitHubSync(
    owner: string,
    repo: string,
    projectId: string | null,
    autoCreateProject: boolean,
    explicitToken: string | null | undefined,
    importReadmeToDocs: boolean,
    userId: string,
  ) {
    const { repoJson, readmeContent, extraDocs, runs, prs } =
      await this.fetchGitHubSyncPayload(userId, owner, repo, explicitToken);
    const now = new Date();
    const openPrCount = prs.filter((p) => p.state === 'open').length;

    const hubProject = await this.resolveOrCreateRepoHubProject({
      userId,
      fullName: repoJson.full_name,
      repoName: repo,
      description: repoJson.description,
      requestedProjectId: projectId,
      autoCreateProject,
    });
    const resolvedProjectId = hubProject?.id ?? projectId ?? null;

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
        ...(resolvedProjectId ? { projectId: resolvedProjectId } : {}),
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
        projectId: resolvedProjectId,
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

    let docsImportedCount = 0;
    if (importReadmeToDocs) {
      if (readmeContent) {
        await this.upsertRepoDocument({
          fullName: repoJson.full_name,
          filePath: 'README.md',
          content: readmeContent,
          projectId: savedRepo.projectId,
          authorId: userId,
        });
        docsImportedCount += 1;
      }

      for (const doc of extraDocs) {
        await this.upsertRepoDocument({
          fullName: repoJson.full_name,
          filePath: doc.path,
          content: doc.content,
          projectId: savedRepo.projectId,
          authorId: userId,
        });
        docsImportedCount += 1;
      }
    }

    return {
      fullName: repoJson.full_name,
      runsCount: runs.length,
      prsCount: prs.length,
      docsImportedCount,
      projectCode: hubProject?.code ?? null,
      projectName: hubProject?.name ?? null,
    };
  }

  async collectReleaseChangesFromGitHub(params: {
    userId: string;
    fullName: string;
    baseRef?: string | null;
    headRef?: string | null;
  }): Promise<{
    tags: string[];
    commits: Array<{ sha: string; message: string; author: string; htmlUrl: string }>;
    pullRequests: Array<{
      number: number;
      title: string;
      body: string;
      author: string;
      labels: string[];
      htmlUrl: string;
      mergedAt: string | null;
      mergeCommitSha: string | null;
    }>;
  }> {
    const [owner, repo] = params.fullName.split('/');
    if (!owner || !repo) {
      return { tags: [], commits: [], pullRequests: [] };
    }

    const [tagsRes, prsRes] = await Promise.all([
      this.fetchWithTokenFallback(
        params.userId,
        `https://api.github.com/repos/${owner}/${repo}/tags?per_page=20`,
      ),
      this.fetchWithTokenFallback(
        params.userId,
        `https://api.github.com/repos/${owner}/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=40`,
      ),
    ]);

    const tags = tagsRes.response.ok
      ? ((await tagsRes.response.json()) as Array<{ name: string }>).map((t) => t.name)
      : [];

    const rawPrs = prsRes.response.ok
      ? ((await prsRes.response.json()) as Array<{
          number: number;
          title: string;
          body?: string | null;
          merged_at?: string | null;
          merge_commit_sha?: string | null;
          html_url: string;
          user?: { login?: string } | null;
          labels?: Array<{ name?: string }>;
        }>)
      : [];

    let commits: Array<{ sha: string; message: string; author: string; htmlUrl: string }> = [];
    if (params.baseRef && params.headRef) {
      const cmpRes = await this.fetchWithTokenFallback(
        params.userId,
        `https://api.github.com/repos/${owner}/${repo}/compare/${encodeURIComponent(params.baseRef)}...${encodeURIComponent(params.headRef)}`,
      );
      if (cmpRes.response.ok) {
        const cmpJson = (await cmpRes.response.json()) as {
          commits?: Array<{
            sha: string;
            html_url: string;
            commit?: { message?: string; author?: { name?: string } };
            author?: { login?: string } | null;
          }>;
        };
        commits = (cmpJson.commits ?? []).map((c) => ({
          sha: c.sha,
          message: c.commit?.message ?? '',
          author: c.author?.login ?? c.commit?.author?.name ?? 'Unknown',
          htmlUrl: c.html_url,
        }));
      }
    } else {
      const refQuery = params.headRef ? `?sha=${encodeURIComponent(params.headRef)}&per_page=25` : '?per_page=25';
      const commitsRes = await this.fetchWithTokenFallback(
        params.userId,
        `https://api.github.com/repos/${owner}/${repo}/commits${refQuery}`,
      );
      if (commitsRes.response.ok) {
        const list = (await commitsRes.response.json()) as Array<{
          sha: string;
          html_url: string;
          commit?: { message?: string; author?: { name?: string } };
          author?: { login?: string } | null;
        }>;
        commits = list.map((c) => ({
          sha: c.sha,
          message: c.commit?.message ?? '',
          author: c.author?.login ?? c.commit?.author?.name ?? 'Unknown',
          htmlUrl: c.html_url,
        }));
      }
    }

    const commitShas = new Set(commits.map((c) => c.sha));
    const mergedPrs = rawPrs
      .filter((pr) => Boolean(pr.merged_at))
      .filter((pr) =>
        commitShas.size > 0 && params.baseRef && params.headRef
          ? Boolean(pr.merge_commit_sha && commitShas.has(pr.merge_commit_sha))
          : true,
      )
      .slice(0, 25)
      .map((pr) => ({
        number: pr.number,
        title: pr.title,
        body: pr.body ?? '',
        author: pr.user?.login ?? 'Unknown',
        labels: (pr.labels ?? []).map((l) => l.name ?? '').filter(Boolean),
        htmlUrl: pr.html_url,
        mergedAt: pr.merged_at ?? null,
        mergeCommitSha: pr.merge_commit_sha ?? null,
      }));

    return { tags, commits, pullRequests: mergedPrs };
  }

  async publishReleaseToGitHub(params: {
    userId: string;
    fullName: string;
    tagName: string;
    name: string;
    body: string;
    targetCommitish?: string | null;
    prerelease?: boolean;
    draft?: boolean;
    existingExternalReleaseId?: string | null;
  }): Promise<{ ok: true; id: string; htmlUrl: string } | { ok: false; error: string }> {
    const [owner, repo] = params.fullName.split('/');
    if (!owner || !repo) {
      return { ok: false, error: 'Invalid repository fullName' };
    }

    const isUpdate = Boolean(params.existingExternalReleaseId);
    const url = isUpdate
      ? `https://api.github.com/repos/${owner}/${repo}/releases/${params.existingExternalReleaseId}`
      : `https://api.github.com/repos/${owner}/${repo}/releases`;

    const payload = {
      tag_name: params.tagName,
      name: params.name,
      body: params.body,
      ...(params.targetCommitish ? { target_commitish: params.targetCommitish } : {}),
      prerelease: Boolean(params.prerelease),
      draft: Boolean(params.draft),
    };

    const { response, tokenUsed } = await this.fetchWithTokenFallback(params.userId, url, {
      method: isUpdate ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        response,
        'publishing GitHub release',
        owner,
        Boolean(tokenUsed),
      );
      return { ok: false, error: msg };
    }

    const json = (await response.json()) as { id: number; html_url: string };
    return { ok: true, id: String(json.id), htmlUrl: json.html_url };
  }
}
