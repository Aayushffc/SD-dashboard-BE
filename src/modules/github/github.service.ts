import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { DocumentCategory, RepoDocSyncMode } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import {
  buildGitHubHeaders,
  fetchGitHubWithTokenList,
  githubEndpoints,
  requestGitHub,
} from '../../common/github/github-client.js';
import type { RequestUser } from '../../common/interfaces/request-user.interface.js';
import { SchedulerService } from '../scheduler/scheduler.service.js';
import type {
  ConnectRepoDto,
  DispatchWorkflowDto,
  ImportDocsDto,
} from './dto/github.dto.js';
import type { RepoIntelligenceService } from './repo-intelligence.service.js';
import type { RepoWorkspaceService } from './repo-workspace.service.js';

const GITHUB_OAUTH_PROVIDER = 'github-oauth';
const GITHUB_PAT_PROVIDER = 'github-pat';

interface GitHubStatePayload {
  sub: string;
  purpose: 'github-oauth';
  returnTo?: string;
}

function sanitizeReturnTo(raw?: string): string {
  if (raw && raw.startsWith('/') && !raw.startsWith('//')) {
    return raw;
  }
  return '/projects';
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

  const ignoredDocPrefixes = [
    'node_modules/',
    '.git/',
    'dist/',
    'build/',
    '.next/',
    'coverage/',
    'vendor/',
    '.turbo/',
  ];

  for (const item of tree) {
    if (item.type !== 'blob') continue;
    const p = item.path;
    const lower = p.toLowerCase();

    if (
      /\.(md|mdx)$/i.test(lower) &&
      !ignoredDocPrefixes.some(
        (prefix) => lower.startsWith(prefix) || lower.includes(`/${prefix}`),
      )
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
    docFiles,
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
    @Optional()
    private readonly moduleRef?: ModuleRef,
    @Optional()
    private readonly schedulerService?: SchedulerService,
  ) {}

  private getRepoIntelligence(): RepoIntelligenceService | undefined {
    try {
      return this.moduleRef?.get<RepoIntelligenceService>(
        'REPO_INTELLIGENCE_SERVICE',
        { strict: false },
      );
    } catch {
      return undefined;
    }
  }

  private getRepoWorkspace(): RepoWorkspaceService | undefined {
    try {
      return this.moduleRef?.get<RepoWorkspaceService>(
        'REPO_WORKSPACE_SERVICE',
        { strict: false },
      );
    } catch {
      return undefined;
    }
  }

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
    preferredAccountId?: string | null,
  ): Promise<
    {
      source: string;
      token: string;
      accountId?: string;
      username?: string;
      kind?: 'oauth' | 'pat' | 'env';
    }[]
  > {
    const candidates: {
      source: string;
      token: string;
      accountId?: string;
      username?: string;
      kind?: 'oauth' | 'pat' | 'env';
    }[] = [];
    const seen = new Set<string>();

    const push = (
      source: string,
      token?: string | null,
      meta?: {
        accountId?: string;
        username?: string;
        kind?: 'oauth' | 'pat' | 'env';
      },
    ) => {
      const trimmed = token?.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        candidates.push({ source, token: trimmed, ...meta });
      }
    };

    push('explicit-pat', explicitToken);

    if (userId) {
      const accounts = await this.prisma.account.findMany({
        where: {
          userId,
          provider: { in: [GITHUB_OAUTH_PROVIDER, 'github', GITHUB_PAT_PROVIDER] },
          access_token: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        select: {
          provider: true,
          providerAccountId: true,
          session_state: true,
          access_token: true,
        },
      });

      const mapped = accounts.map((acc) => ({
        accountId: `${acc.provider}::${acc.providerAccountId}`,
        kind: (acc.provider === GITHUB_PAT_PROVIDER ? 'pat' : 'oauth') as 'oauth' | 'pat',
        username: acc.session_state ?? undefined,
        token: acc.access_token,
      }));

      if (preferredAccountId) {
        const preferred = mapped.find((m) => m.accountId === preferredAccountId);
        if (preferred) {
          push(preferred.kind === 'pat' ? 'saved-pat' : 'oauth', preferred.token, {
            accountId: preferred.accountId,
            username: preferred.username,
            kind: preferred.kind,
          });
        }
      }

      for (const acc of mapped) {
        if (acc.kind === 'oauth') {
          push('oauth', acc.token, {
            accountId: acc.accountId,
            username: acc.username,
            kind: 'oauth',
          });
        }
      }
      for (const acc of mapped) {
        if (acc.kind === 'pat') {
          push('saved-pat', acc.token, {
            accountId: acc.accountId,
            username: acc.username,
            kind: 'pat',
          });
        }
      }
    }

    push('env-token', this.configService.get<string>('integrations.githubToken'), {
      accountId: 'env::github-token',
      username: 'Environment Token',
      kind: 'env',
    });

    // Workspace-wide fallback so Entra/new users or background syncs never hit GitHub's 60 req/hr unauthenticated IP rate limit when another workspace account has connected GitHub
    const workspaceAccounts = await this.prisma.account.findMany({
      where: {
        ...(userId ? { userId: { not: userId } } : {}),
        provider: { in: [GITHUB_PAT_PROVIDER, GITHUB_OAUTH_PROVIDER, 'github'] },
        access_token: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      take: 8,
      select: {
        provider: true,
        providerAccountId: true,
        session_state: true,
        access_token: true,
      },
    });

    for (const acc of workspaceAccounts) {
      const kind = acc.provider === GITHUB_PAT_PROVIDER ? 'pat' : 'oauth';
      push(kind === 'pat' ? 'workspace-pat' : 'workspace-oauth', acc.access_token, {
        accountId: `${acc.provider}::${acc.providerAccountId}`,
        username: acc.session_state ?? undefined,
        kind,
      });
    }

    return candidates;
  }

  async fetchGitHubApi(
    userId: string,
    url: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      explicitToken?: string | null;
      preferredAccountId?: string | null;
    } = {},
  ): Promise<{ response: Response; tokenUsed: string | null }> {
    return this.fetchWithTokenFallback(userId, url, options);
  }

  private async fetchWithTokenFallback(
    userId: string,
    url: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      explicitToken?: string | null;
      preferredAccountId?: string | null;
    } = {},
  ): Promise<{ response: Response; tokenUsed: string | null }> {
    const candidates = await this.getTokenCandidates(
      userId,
      options.explicitToken,
      options.preferredAccountId,
    );
    return fetchGitHubWithTokenList(
      url,
      candidates.map((c) => c.token),
      {
        method: options.method,
        headers: options.headers,
        body: options.body,
      },
    );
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
      if (ghMessage.toLowerCase().includes('rate limit')) {
        return hadToken
          ? `GitHub API rate limit exceeded for the active token (${ghMessage}). Wait a few minutes or save another Personal Access Token (PAT) under GitHub Connection.`
          : `GitHub API rate limit exceeded because no GitHub OAuth or PAT token is connected yet. Connect GitHub OAuth or save a Personal Access Token (PAT) under GitHub Connection.`;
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

  private readonly orgCache = new Map<string, { orgs: string[]; expiresAt: number }>();

  private async fetchTokenOrganizations(token: string): Promise<string[]> {
    const now = Date.now();
    const cached = this.orgCache.get(token);
    if (cached && cached.expiresAt > now) {
      return cached.orgs;
    }

    try {
      const res = await requestGitHub(githubEndpoints.userOrgs(50), {
        token,
        timeoutMs: 4000,
      });
      if (!res.ok) return [];
      const orgs = (await res.json()) as Array<{ login?: string }>;
      const list = orgs
        .map((o) => o.login)
        .filter((v): v is string => Boolean(v))
        .sort((a, b) => a.localeCompare(b));
      this.orgCache.set(token, { orgs: list, expiresAt: now + 60_000 });
      return list;
    } catch {
      return [];
    }
  }

  async getOAuthSummary(userId: string) {
    const oauthStatus = await this.getOAuthStatus(userId);
    return {
      oauthStatus,
      hasEnvToken: Boolean(this.configService.get<string>('integrations.githubToken')),
    };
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
      select: {
        provider: true,
        providerAccountId: true,
        session_state: true,
        scope: true,
        access_token: true,
        updatedAt: true,
      },
    });

    const connectedAccounts = await Promise.all(
      accounts.map(async (acc) => {
        const organizations = acc.access_token
          ? await this.fetchTokenOrganizations(acc.access_token)
          : [];
        return {
          id: `${acc.provider}::${acc.providerAccountId}`,
          kind: (acc.provider === GITHUB_PAT_PROVIDER ? 'pat' : 'oauth') as 'oauth' | 'pat',
          username: acc.session_state ?? 'github-user',
          scopes: acc.scope ?? null,
          organizations,
          updatedAt: acc.updatedAt,
        };
      }),
    );

    const oauthAccount = connectedAccounts.find((a) => a.kind === 'oauth');
    const patAccount = connectedAccounts.find((a) => a.kind === 'pat');
    const allOrgs = Array.from(
      new Set(connectedAccounts.flatMap((a) => a.organizations)),
    ).sort((a, b) => a.localeCompare(b));

    return {
      oauthConfigured: cfg.configured,
      connected: Boolean(oauthAccount),
      githubUsername: oauthAccount?.username ?? null,
      patConfigured: Boolean(patAccount),
      patUsername: patAccount?.username ?? null,
      callbackUrl: cfg.redirectUri,
      accounts: connectedAccounts,
      organizations: allOrgs,
    };
  }

  async createOAuthAuthorizeUrl(
    userId: string,
    returnTo?: string,
  ): Promise<{ url: string }> {
    const cfg = this.getOAuthConfig();
    if (!cfg.configured) {
      throw new BadRequestException(
        'GitHub OAuth is not configured on the backend. Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET.',
      );
    }

    const secret = this.configService.get<string>('auth.jwtSecret');
    const state = await this.jwtService.signAsync(
      {
        sub: userId,
        purpose: 'github-oauth',
        returnTo: sanitizeReturnTo(returnTo),
      } satisfies GitHubStatePayload,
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
    let returnTo = '/projects';

    if (errorParam) {
      return `${cfg.frontendUrl}${returnTo}?github_error=${encodeURIComponent(errorParam)}`;
    }

    if (!code || !state) {
      return `${cfg.frontendUrl}${returnTo}?github_error=${encodeURIComponent('Missing OAuth code or state')}`;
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
      returnTo = sanitizeReturnTo(payload.returnTo);
    } catch {
      return `${cfg.frontendUrl}${returnTo}?github_error=${encodeURIComponent('Expired or invalid OAuth state')}`;
    }

    const baseRedirect = `${cfg.frontendUrl}${returnTo}`;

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

    const userRes = await requestGitHub(githubEndpoints.user(), {
      token: tokenJson.access_token,
    });

    if (!userRes.ok) {
      return `${baseRedirect}?github_error=${encodeURIComponent('Failed to fetch GitHub user profile')}`;
    }

    const ghUser = (await userRes.json()) as { id: number; login: string };

    const scopedProviderAccountId = `${payload.sub}-${ghUser.id}`;

    // Migrate/cleanup legacy unscoped row for this user if present so one user never stores duplicate rows for the same GitHub account
    await this.prisma.account.deleteMany({
      where: {
        userId: payload.sub,
        provider: GITHUB_OAUTH_PROVIDER,
        providerAccountId: String(ghUser.id),
      },
    });

    await this.prisma.account.upsert({
      where: {
        provider_providerAccountId: {
          provider: GITHUB_OAUTH_PROVIDER,
          providerAccountId: scopedProviderAccountId,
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
        providerAccountId: scopedProviderAccountId,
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
    const userRes = await requestGitHub(githubEndpoints.user(), {
      token: trimmed,
    });

    if (!userRes.ok) {
      throw new BadRequestException(
        `GitHub rejected that token (${userRes.status}). Verify it is valid and not expired.`,
      );
    }

    const ghUser = (await userRes.json()) as { id: number; login: string };
    const scopes = userRes.headers.get('x-oauth-scopes') ?? 'pat';
    const providerAccountId = `${userId}-${ghUser.id}`;

    await this.prisma.account.upsert({
      where: {
        provider_providerAccountId: {
          provider: GITHUB_PAT_PROVIDER,
          providerAccountId,
        },
      },
      update: {
        access_token: trimmed,
        scope: scopes,
        session_state: ghUser.login,
      },
      create: {
        userId,
        type: 'token',
        provider: GITHUB_PAT_PROVIDER,
        providerAccountId,
        access_token: trimmed,
        token_type: 'bearer',
        scope: scopes,
        session_state: ghUser.login,
      },
    });

    this.orgCache.delete(trimmed);
    return { saved: true, githubUsername: ghUser.login };
  }

  async removeConnectedAccount(userId: string, accountId: string) {
    const decoded = decodeURIComponent(accountId);
    const sepIdx = decoded.indexOf('::');
    if (sepIdx <= 0) {
      throw new BadRequestException('Invalid connected GitHub account identifier.');
    }
    const provider = decoded.slice(0, sepIdx);
    const providerAccountId = decoded.slice(sepIdx + 2);
    if (
      !providerAccountId ||
      ![GITHUB_OAUTH_PROVIDER, 'github', GITHUB_PAT_PROVIDER].includes(provider)
    ) {
      throw new BadRequestException('Unsupported GitHub account provider.');
    }

    const deleted = await this.prisma.account.deleteMany({
      where: {
        userId,
        provider,
        providerAccountId,
      },
    });
    if (deleted.count === 0) {
      throw new NotFoundException('Connected GitHub account not found.');
    }
    this.orgCache.clear();
    return { removed: true };
  }

  async clearPatToken(userId: string) {
    await this.prisma.account.deleteMany({
      where: { userId, provider: GITHUB_PAT_PROVIDER },
    });
    return { cleared: true };
  }

  async listAccessibleRepos(userId: string, requestedAccountId?: string | null) {
    const allCandidates = await this.getTokenCandidates(userId);
    const userCandidates = allCandidates.filter(
      (c) => c.source === 'oauth' || c.source === 'saved-pat',
    );
    const baseCandidates =
      userCandidates.length > 0 ? userCandidates : allCandidates;
    const targetCandidates = requestedAccountId
      ? baseCandidates.filter((c) => c.accountId === requestedAccountId)
      : baseCandidates;

    if (targetCandidates.length === 0) {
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
        accountId: string | null;
        accountUsername: string | null;
        accountKind: 'oauth' | 'pat' | 'env' | null;
        accountIds: string[];
      }
    >();

    for (const candidate of targetCandidates) {
      for (let page = 1; page <= 5; page += 1) {
        const res = await requestGitHub(githubEndpoints.userRepos(page, 100), {
          token: candidate.token,
        });
        if (!res.ok) break;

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
          const existing = repoMap.get(r.id);
          if (existing) {
            if (candidate.accountId && !existing.accountIds.includes(candidate.accountId)) {
              existing.accountIds.push(candidate.accountId);
            }
            continue;
          }
          repoMap.set(r.id, {
            id: r.id,
            fullName: r.full_name,
            owner: r.owner?.login ?? r.full_name.split('/')[0] ?? '',
            name: r.name,
            description: r.description,
            isPrivate: r.private,
            defaultBranch: r.default_branch,
            url: r.html_url,
            accountId: candidate.accountId ?? null,
            accountUsername: candidate.username ?? null,
            accountKind: candidate.kind ?? null,
            accountIds: candidate.accountId ? [candidate.accountId] : [],
          });
        }

        if (repos.length < 100) break;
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
          orderBy: [{ prNumber: 'desc' }],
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
      dto.projectId,
      dto.token,
      dto.importReadmeToDocs ?? false,
      userId,
      dto.accountId,
    );
  }

  async resync(userId: string, repositoryId: string, token?: string | null) {
    const existing = await this.getRepositoryOrThrow(repositoryId);
    const repoIntelligence = this.getRepoIntelligence();
    repoIntelligence?.updateSyncProgress?.(existing.id, {
      status: 'syncing',
      stage: 1,
      totalStages: 4,
      stageLabel: 'Fetching repository metadata, PRs & workflow runs...',
      detail: existing.fullName,
      processedFiles: 0,
      totalFiles: 0,
      error: null,
      startedAt: new Date().toISOString(),
      completedAt: null,
    });

    return this.persistGitHubSync(
      existing.owner,
      existing.repo,
      existing.projectId,
      token,
      false,
      userId,
      null,
      { forceFullIndex: true, syncLinkedDocs: true },
    );
  }

  async remove(repositoryId: string) {
    await this.getRepositoryOrThrow(repositoryId);
    await this.prisma.repositoryConnection.delete({ where: { id: repositoryId } });
    return { deleted: true };
  }

  async updateRepoSettings(
    repositoryId: string,
    user: RequestUser,
    docSyncMode: RepoDocSyncMode,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const canManageRestricted = (user.permissions ?? []).includes('settings:manage');
    if (
      (docSyncMode === 'RESTRICTED' || repo.docSyncMode === 'RESTRICTED') &&
      !canManageRestricted
    ) {
      throw new ForbiddenException(
        'Only Admins (settings:manage) can enable or modify Restricted documentation sync mode.',
      );
    }

    const updated = await this.prisma.repositoryConnection.update({
      where: { id: repositoryId },
      data: { docSyncMode },
      select: { id: true, fullName: true, docSyncMode: true },
    });
    return updated;
  }

  async registerRepoWebhook(
    userId: string,
    repositoryId: string,
    webhookBaseUrl?: string | null,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const baseUrl = (
      webhookBaseUrl?.trim() ||
      process.env.RENDER_EXTERNAL_URL ||
      process.env.BACKEND_URL ||
      ''
    ).replace(/\/+$/, '');

    if (!baseUrl || baseUrl.includes('localhost') || baseUrl.includes('127.0.0.1')) {
      throw new BadRequestException(
        'Auto-sync webhooks cannot be set up on localhost. Please register the webhook from your deployed environment.',
      );
    }

    const webhookUrl = `${baseUrl}/api/github/webhooks`;
    const secret = this.configService.get<string>('integrations.githubWebhookSecret')?.trim();

    const result = await this.ensureGitHubWebhook({
      userId,
      fullName: repo.fullName,
      webhookUrl,
      secret: secret || undefined,
    });

    if (!result.ok) {
      throw new BadRequestException(result.error);
    }

    await this.prisma.repositoryConnection.update({
      where: { id: repositoryId },
      data: { githubWebhookId: result.webhookId },
    });

    return {
      registered: true,
      webhookId: result.webhookId,
      webhookUrl,
    };
  }

  async getRepoDetails(userId: string, repositoryId: string) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const [workflowsAttempt, branchesAttempt, treeSummary] = await Promise.all([
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.workflows(repo.owner, repo.repo, 30),
      ),
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.branches(repo.owner, repo.repo, 30),
      ),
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
      targetPaths = tree.docFiles.map((d) => d.path);
    }

    const importedTitles: string[] = [];
    for (let i = 0; i < targetPaths.length; i += 8) {
      const batch = targetPaths.slice(i, i + 8);
      const batchContents = await Promise.all(
        batch.map(async (filePath) => ({
          filePath,
          content: await this.fetchRawRepoFile(
            userId,
            repo.owner,
            repo.repo,
            filePath,
            dto.token,
          ),
        })),
      );
      for (const item of batchContents) {
        if (!item.content) continue;
        const title = await this.upsertRepoDocument({
          fullName: repo.fullName,
          filePath: item.filePath,
          content: item.content,
          projectId: repo.projectId,
          authorId: userId,
          repositoryId: repo.id,
          branch: repo.defaultBranch,
        });
        importedTitles.push(title);
      }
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
    const url = githubEndpoints.workflowDispatch(repo.owner, repo.repo, workflowId);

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
    const url = githubEndpoints.runAction(repo.owner, repo.repo, githubRunId, action);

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

  async fetchRawRepoFile(
    userId: string,
    owner: string,
    repo: string,
    filePath: string,
    explicitToken?: string | null,
    ref?: string | null,
  ): Promise<string | null> {
    const { response } = await this.fetchWithTokenFallback(
      userId,
      githubEndpoints.contents(owner, repo, filePath, ref),
      {
        headers: buildGitHubHeaders(undefined, { raw: true }),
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
      githubEndpoints.tree(owner, repo, branch, true),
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
    projectId: string;
    authorId: string;
    repositoryId?: string;
    branch?: string;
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
      if (existingDoc.syncStatus === 'PR_OPEN') {
        return existingDoc.title;
      }
      if (
        existingDoc.content === params.content &&
        existingDoc.importedContent === params.content &&
        existingDoc.projectId === params.projectId &&
        (!params.repositoryId || existingDoc.repositoryId === params.repositoryId)
      ) {
        return existingDoc.title;
      }

      const nextVersion = existingDoc.version + 1;
      await this.prisma.document.update({
        where: { id: existingDoc.id },
        data: {
          title,
          content: params.content,
          importedContent: params.content,
          category,
          version: nextVersion,
          projectId: params.projectId,
          ...(params.repositoryId ? { repositoryId: params.repositoryId } : {}),
          filePath: cleanPath,
          ...(params.branch ? { branch: params.branch } : {}),
          syncStatus: 'SYNCED',
          revisions: {
            create: {
              version: nextVersion,
              content: params.content,
              summary: `Synced from ${params.fullName}:${cleanPath}`,
              editedById: params.authorId,
            },
          },
        },
      });
    } else {
      await this.prisma.document.create({
        data: {
          title,
          slug: docSlug,
          category,
          content: params.content,
          importedContent: params.content,
          projectId: params.projectId,
          authorId: params.authorId,
          ...(params.repositoryId ? { repositoryId: params.repositoryId } : {}),
          filePath: cleanPath,
          ...(params.branch ? { branch: params.branch } : {}),
          syncStatus: 'SYNCED',
          revisions: {
            create: {
              version: 1,
              content: params.content,
              summary: `Imported from ${params.fullName}:${cleanPath}`,
              editedById: params.authorId,
            },
          },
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
    fetchExtraDocs = false,
    preferredAccountId?: string | null,
  ) {
    const repoAttempt = await this.fetchWithTokenFallback(
      userId,
      githubEndpoints.repo(owner, repo),
      { explicitToken, preferredAccountId },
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
      language?: string | null;
      visibility?: string | null;
      private: boolean;
      stargazers_count: number;
    };

    const [readmeAttempt, runsAttempt, prsAttempt, treeSummary] = await Promise.all([
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.readme(owner, repo),
        {
          headers: buildGitHubHeaders(undefined, { raw: true }),
          explicitToken: effectiveToken,
        },
      ),
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.runs(owner, repo, 15),
        { explicitToken: effectiveToken },
      ),
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.pulls(owner, repo, { state: 'all', perPage: 30 }),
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
          merged_at?: string | null;
          html_url: string;
          user?: { login?: string };
          head?: { ref?: string };
          base?: { ref?: string };
        }[])
      : [];

    const docsFolderFiles = fetchExtraDocs
      ? treeSummary.docFiles.filter((d) => d.path.toLowerCase() !== 'readme.md')
      : [];

    const extraDocs: { path: string; content: string | null }[] = [];
    if (fetchExtraDocs) {
      for (let i = 0; i < docsFolderFiles.length; i += 8) {
        const batch = docsFolderFiles.slice(i, i + 8);
        const fetched = await Promise.all(
          batch.map(async (d) => ({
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
        extraDocs.push(...fetched);
      }
    }

    return {
      repoJson,
      readmeContent,
      extraDocs: extraDocs.filter(
        (d): d is { path: string; content: string } => Boolean(d.content),
      ),
      treeSummary,
      runs: runsJson.workflow_runs ?? [],
      prs: Array.isArray(prsJson) ? prsJson : [],
    };
  }

  private async enrichPullRequestsWithChangedFiles<
    T extends { number: number; state: string },
  >(
    userId: string,
    owner: string,
    repo: string,
    prs: T[],
    repositoryId?: string,
    explicitToken?: string | null,
    preferredAccountId?: string | null,
  ): Promise<Map<number, number>> {
    const counts = new Map<number, number>();
    if (prs.length === 0) return counts;

    if (repositoryId) {
      const existing = await this.prisma.gitHubPullRequest.findMany({
        where: {
          repositoryId,
          prNumber: { in: prs.map((p) => p.number) },
        },
        select: { prNumber: true, changedFilesCount: true },
      });
      for (const row of existing) {
        if (row.changedFilesCount > 0) {
          counts.set(row.prNumber, row.changedFilesCount);
        }
      }
    }

    const toFetch = prs.filter(
      (pr) => pr.state === 'open' || !counts.has(pr.number),
    );
    for (let i = 0; i < toFetch.length; i += 6) {
      const batch = toFetch.slice(i, i + 6);
      const results = await Promise.all(
        batch.map(async (pr) => {
          try {
            const attempt = await this.fetchWithTokenFallback(
              userId,
              githubEndpoints.pull(owner, repo, pr.number),
              { explicitToken, preferredAccountId },
            );
            if (!attempt.response.ok) return null;
            const detail = (await attempt.response.json()) as {
              changed_files?: number;
            };
            return {
              number: pr.number,
              changedFilesCount:
                typeof detail.changed_files === 'number' ? detail.changed_files : 0,
            };
          } catch {
            return null;
          }
        }),
      );
      for (const item of results) {
        if (item) {
          counts.set(item.number, item.changedFilesCount);
        }
      }
    }

    return counts;
  }

  private async requireRepoHubProject(
    requestedProjectId: string,
  ): Promise<{ id: string; code: string; name: string }> {
    const project = await this.prisma.project.findUnique({
      where: { id: requestedProjectId },
      select: { id: true, code: true, name: true },
    });
    if (!project) {
      throw new NotFoundException(
        'Selected Project not found. Every repository must belong to a Project.',
      );
    }
    return project;
  }

  async syncRepositoryReleasesToDashboard(userId: string, repositoryId: string) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const syncedCount = await this.syncGitHubReleasesToDashboard({
      userId,
      repositoryId: repo.id,
      projectId: repo.projectId,
      owner: repo.owner,
      repo: repo.repo,
      defaultBranch: repo.defaultBranch,
      throwOnError: true,
    });
    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      syncedCount,
    };
  }

  private async syncGitHubReleasesToDashboard(params: {
    userId: string;
    repositoryId: string;
    projectId: string;
    owner: string;
    repo: string;
    defaultBranch: string;
    explicitToken?: string | null;
    preferredAccountId?: string | null;
    throwOnError?: boolean;
  }): Promise<number> {
    let attempt: Awaited<ReturnType<GithubService['fetchWithTokenFallback']>> | null = null;
    try {
      attempt = await this.fetchWithTokenFallback(
        params.userId,
        githubEndpoints.releases(params.owner, params.repo, { perPage: 100, page: 1 }),
        {
          explicitToken: params.explicitToken,
          preferredAccountId: params.preferredAccountId,
        },
      );
    } catch (err) {
      if (params.throwOnError) throw err;
      return 0;
    }

    if (!attempt.response.ok) {
      if (params.throwOnError) {
        const msg = await this.buildGitHubErrorMessage(
          attempt.response,
          `syncing GitHub releases for ${params.owner}/${params.repo}`,
          params.owner,
          Boolean(attempt.tokenUsed),
        );
        throw new BadRequestException(msg);
      }
      return 0;
    }

    const rawReleases = (await attempt.response.json()) as Array<{
      id: number;
      tag_name: string;
      name?: string | null;
      body?: string | null;
      draft: boolean;
      prerelease: boolean;
      html_url: string;
      published_at?: string | null;
      created_at: string;
      target_commitish?: string | null;
    }>;

    let syncedCount = 0;
    for (const rel of rawReleases) {
      if (rel.draft || !rel.tag_name?.trim()) continue;
      const version = rel.tag_name.trim().replace(/^v(?=\d)/i, '');
      const environment = rel.prerelease ? 'STAGING' : 'PRODUCTION';

      const existing = await this.prisma.projectRelease.findFirst({
        where: {
          projectId: params.projectId,
          environment,
          OR: [{ version }, { targetTag: rel.tag_name.trim() }],
        },
        select: { id: true },
      });
      if (existing) continue;

      const publishedAt = rel.published_at
        ? new Date(rel.published_at)
        : new Date(rel.created_at);
      const releaseTitle = rel.name?.trim() || rel.tag_name.trim();
      const markdownBody =
        rel.body?.trim() || `Published from GitHub release \`${rel.tag_name.trim()}\`.`;

      try {
        const created = await this.prisma.projectRelease.create({
          data: {
            projectId: params.projectId,
            repositoryId: params.repositoryId,
            name: releaseTitle,
            version,
            releaseType: 'MINOR',
            environment,
            status: 'PUBLISHED',
            sourceBranch: rel.target_commitish || params.defaultBranch,
            targetTag: rel.tag_name.trim(),
            deploymentUrl: rel.html_url,
            publishedAt,
            ownerId: params.userId,
          },
        });

        const note = await this.prisma.projectReleaseNote.create({
          data: {
            releaseId: created.id,
            audience: 'INTERNAL',
            visibility: 'INTERNAL_ONLY',
            title: `${releaseTitle} Release Notes`,
            summary: `Synced from GitHub release ${rel.tag_name.trim()}`,
            markdownContent: markdownBody,
            versionNumber: 1,
            isApproved: true,
            approvedVersion: 1,
            editedById: params.userId,
          },
        });

        await this.prisma.projectReleasePublication.create({
          data: {
            releaseId: created.id,
            noteId: note.id,
            noteVersion: 1,
            targetType: 'GITHUB_RELEASE',
            targetName: `${params.owner}/${params.repo} (${rel.tag_name.trim()})`,
            status: 'PUBLISHED',
            idempotencyKey: `gh-sync:${params.repositoryId}:${rel.id}`,
            externalReleaseId: String(rel.id),
            externalUrl: rel.html_url,
            publishedAt,
            publishedById: params.userId,
          },
        });
        syncedCount += 1;
      } catch {
        // Ignore unique conflict on concurrent syncs
      }
    }

    return syncedCount;
  }

  private async persistGitHubSync(
    owner: string,
    repo: string,
    projectId: string,
    explicitToken: string | null | undefined,
    importReadmeToDocs: boolean,
    userId: string,
    preferredAccountId?: string | null,
    options?: { forceFullIndex?: boolean; syncLinkedDocs?: boolean },
  ) {
    const hubProject = await this.requireRepoHubProject(projectId);
    const { repoJson, readmeContent, extraDocs, treeSummary, runs, prs } =
      await this.fetchGitHubSyncPayload(
        userId,
        owner,
        repo,
        explicitToken,
        importReadmeToDocs,
        preferredAccountId,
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
        language: repoJson.language ?? null,
        visibility: repoJson.visibility ?? (repoJson.private ? 'private' : 'public'),
        isPrivate: repoJson.private,
        starsCount: repoJson.stargazers_count,
        openPrCount,
        ...(readmeContent !== null ? { readmeContent, readmeSyncedAt: now } : {}),
        lastSyncedAt: now,
        projectId: hubProject.id,
      },
      create: {
        provider: 'GITHUB',
        owner,
        repo,
        fullName: repoJson.full_name,
        defaultBranch: repoJson.default_branch,
        url: repoJson.html_url,
        description: repoJson.description,
        language: repoJson.language ?? null,
        visibility: repoJson.visibility ?? (repoJson.private ? 'private' : 'public'),
        isPrivate: repoJson.private,
        starsCount: repoJson.stargazers_count,
        openPrCount,
        readmeContent,
        readmeSyncedAt: readmeContent ? now : null,
        lastSyncedAt: now,
        projectId: hubProject.id,
      },
    });

    const repoIntelligence = this.getRepoIntelligence();
    repoIntelligence?.updateSyncProgress?.(savedRepo.id, {
      status: 'syncing',
      stage: 2,
      totalStages: 4,
      stageLabel: 'Syncing workflow runs, PRs & GitHub releases...',
      detail: `${runs.length} runs · ${prs.length} PRs`,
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

    const prChangedCounts = await this.enrichPullRequestsWithChangedFiles(
      userId,
      owner,
      repo,
      prs,
      savedRepo.id,
      explicitToken,
      preferredAccountId,
    );

    for (const pr of prs) {
      const changedFilesCount = prChangedCounts.get(pr.number);
      await this.prisma.gitHubPullRequest.upsert({
        where: {
          repositoryId_prNumber: {
            repositoryId: savedRepo.id,
            prNumber: pr.number,
          },
        },
        update: {
          title: pr.title,
          state: pr.merged_at ? 'merged' : pr.state,
          author: pr.user?.login ?? null,
          sourceBranch: pr.head?.ref ?? null,
          targetBranch: pr.base?.ref ?? null,
          htmlUrl: pr.html_url,
          ...(changedFilesCount !== undefined ? { changedFilesCount } : {}),
        },
        create: {
          repositoryId: savedRepo.id,
          prNumber: pr.number,
          title: pr.title,
          state: pr.merged_at ? 'merged' : pr.state,
          author: pr.user?.login ?? null,
          sourceBranch: pr.head?.ref ?? null,
          targetBranch: pr.base?.ref ?? null,
          htmlUrl: pr.html_url,
          changedFilesCount: changedFilesCount ?? 0,
        },
      });
    }

    const releasesSyncedCount = await this.syncGitHubReleasesToDashboard({
      userId,
      repositoryId: savedRepo.id,
      projectId: savedRepo.projectId,
      owner,
      repo,
      defaultBranch: repoJson.default_branch,
      explicitToken,
      preferredAccountId,
    }).catch(() => 0);

    let docsImportedCount = 0;
    repoIntelligence?.updateSyncProgress?.(savedRepo.id, {
      stage: 3,
      totalStages: 4,
      stageLabel: 'Refreshing documentation & queuing code/test scan...',
      detail:
        releasesSyncedCount > 0
          ? `${releasesSyncedCount} new release(s) synced`
          : null,
    });
    if (importReadmeToDocs) {
      if (readmeContent) {
        await this.upsertRepoDocument({
          fullName: repoJson.full_name,
          filePath: 'README.md',
          content: readmeContent,
          projectId: savedRepo.projectId,
          authorId: userId,
          repositoryId: savedRepo.id,
          branch: repoJson.default_branch,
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
          repositoryId: savedRepo.id,
          branch: repoJson.default_branch,
        });
        docsImportedCount += 1;
      }
    } else if (options?.syncLinkedDocs) {
      const linkedDocs = await this.prisma.document.findMany({
        where: { repositoryId: savedRepo.id, filePath: { not: null } },
        select: { filePath: true, syncStatus: true },
      });

      if (linkedDocs.length > 0) {
        const linkedPathSet = new Set(
          linkedDocs
            .map((d) => d.filePath)
            .filter((p): p is string => Boolean(p)),
        );
        const editableLinkedPaths = linkedDocs
          .filter((d) => d.syncStatus !== 'PR_OPEN' && Boolean(d.filePath))
          .map((d) => d.filePath as string);
        const newDocPaths = treeSummary.docFiles
          .map((d) => d.path)
          .filter((p) => !linkedPathSet.has(p));
        const pathsToRefresh = Array.from(
          new Set([...editableLinkedPaths, ...newDocPaths]),
        );

        for (let i = 0; i < pathsToRefresh.length; i += 8) {
          const batch = pathsToRefresh.slice(i, i + 8);
          const fetched = await Promise.all(
            batch.map(async (filePath) => ({
              filePath,
              content: await this.fetchRawRepoFile(
                userId,
                owner,
                repo,
                filePath,
                explicitToken,
                repoJson.default_branch,
              ),
            })),
          );
          for (const item of fetched) {
            if (!item.content) continue;
            await this.upsertRepoDocument({
              fullName: repoJson.full_name,
              filePath: item.filePath,
              content: item.content,
              projectId: savedRepo.projectId,
              authorId: userId,
              repositoryId: savedRepo.id,
              branch: repoJson.default_branch,
            });
            docsImportedCount += 1;
          }
        }
      }
    }

    let indexingQueued = false;
    if (repoIntelligence) {
      indexingQueued = true;
      await this.prisma.repositoryConnection.update({
        where: { id: savedRepo.id },
        data: { indexingStatus: 'INDEXING', indexingError: null },
      });
      void repoIntelligence
        .indexRepository({
          repositoryId: savedRepo.id,
          userId,
          mode:
            options?.forceFullIndex || !savedRepo.indexedCommitSha
              ? 'full'
              : 'incremental',
          deep: true,
          explicitToken,
        })
        .catch(() => undefined);
    }

    return {
      fullName: repoJson.full_name,
      runsCount: runs.length,
      prsCount: prs.length,
      docsImportedCount,
      projectCode: hubProject?.code ?? null,
      projectName: hubProject?.name ?? null,
      indexingQueued,
      intelligence: null,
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
        githubEndpoints.tags(owner, repo, 20),
      ),
      this.fetchWithTokenFallback(
        params.userId,
        githubEndpoints.pulls(owner, repo, {
          state: 'closed',
          sort: 'updated',
          direction: 'desc',
          perPage: 40,
        }),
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
        githubEndpoints.compare(owner, repo, params.baseRef, params.headRef),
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
      const commitsRes = await this.fetchWithTokenFallback(
        params.userId,
        githubEndpoints.commits(owner, repo, { sha: params.headRef, perPage: 25 }),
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
      ? githubEndpoints.release(owner, repo, params.existingExternalReleaseId!)
      : githubEndpoints.releases(owner, repo);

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

  async getRepoBranchesAndTags(userId: string, repositoryId: string) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const [branchesRes, tagsRes] = await Promise.all([
      this.fetchWithTokenFallback(userId, githubEndpoints.branches(repo.owner, repo.repo, 50)),
      this.fetchWithTokenFallback(userId, githubEndpoints.tags(repo.owner, repo.repo, 30)),
    ]);

    const branches = branchesRes.response.ok
      ? ((await branchesRes.response.json()) as Array<{ name: string }>).map((b) => b.name)
      : [repo.defaultBranch];
    const tags = tagsRes.response.ok
      ? ((await tagsRes.response.json()) as Array<{ name: string }>).map((t) => t.name)
      : [];

    if (!branches.includes(repo.defaultBranch)) {
      branches.unshift(repo.defaultBranch);
    }

    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      defaultBranch: repo.defaultBranch,
      branches,
      tags,
    };
  }

  async getPullRequestWithCommits(
    userId: string,
    fullName: string,
    prNumber: number,
  ): Promise<{
    number: number;
    title: string;
    body: string;
    author: string;
    labels: string[];
    htmlUrl: string;
    headBranch: string;
    baseBranch: string;
    mergedAt: string | null;
    mergeCommitSha: string | null;
    commits: Array<{ sha: string; message: string; author: string; htmlUrl: string }>;
  } | null> {
    const [owner, repo] = fullName.split('/');
    if (!owner || !repo) return null;
    const [prRes, commitsRes] = await Promise.all([
      this.fetchWithTokenFallback(userId, githubEndpoints.pull(owner, repo, prNumber)),
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.pullCommits(owner, repo, prNumber, 50),
      ),
    ]);
    if (!prRes.response.ok) return null;

    const prJson = (await prRes.response.json()) as {
      number: number;
      title: string;
      body?: string | null;
      html_url: string;
      merged_at?: string | null;
      merge_commit_sha?: string | null;
      user?: { login?: string } | null;
      labels?: Array<{ name?: string }>;
      head?: { ref?: string };
      base?: { ref?: string };
    };

    const commits = commitsRes.response.ok
      ? ((await commitsRes.response.json()) as Array<{
          sha: string;
          html_url: string;
          commit?: { message?: string; author?: { name?: string } };
          author?: { login?: string } | null;
        }>).map((pc) => ({
          sha: pc.sha,
          message: pc.commit?.message ?? pc.sha.slice(0, 7),
          author: pc.author?.login ?? pc.commit?.author?.name ?? 'GitHub',
          htmlUrl: pc.html_url,
        }))
      : [];

    return {
      number: prJson.number,
      title: prJson.title,
      body: prJson.body ?? '',
      author: prJson.user?.login ?? 'GitHub',
      labels: (prJson.labels ?? []).map((l) => l.name ?? '').filter(Boolean),
      htmlUrl: prJson.html_url,
      headBranch: prJson.head?.ref ?? 'feature',
      baseBranch: prJson.base?.ref ?? 'main',
      mergedAt: prJson.merged_at ?? null,
      mergeCommitSha: prJson.merge_commit_sha ?? null,
      commits,
    };
  }

  async getLatestMergedPrOnBranch(
    userId: string,
    repositoryId: string,
    requestedBranch?: string | null,
    requestedPrNumber?: number | null,
    page = 1,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const refs = await this.getRepoBranchesAndTags(userId, repositoryId);
    const selectedBranch =
      requestedBranch && refs.branches.includes(requestedBranch)
        ? requestedBranch
        : repo.defaultBranch;
    const safePage = Math.max(1, Math.floor(page || 1));

    const [prsAttempt, commitsAttempt] = await Promise.all([
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.pulls(repo.owner, repo.repo, {
          state: 'closed',
          base: selectedBranch,
          sort: 'updated',
          direction: 'desc',
          perPage: 50,
          page: safePage,
        }),
      ),
      this.fetchWithTokenFallback(
        userId,
        githubEndpoints.commits(repo.owner, repo.repo, {
          sha: selectedBranch,
          perPage: 20,
          page: safePage,
        }),
      ),
    ]);

    const rawPrs = prsAttempt.response.ok
      ? ((await prsAttempt.response.json()) as Array<{
          number: number;
          title: string;
          body?: string | null;
          merged_at?: string | null;
          merge_commit_sha?: string | null;
          html_url: string;
          user?: { login?: string } | null;
          labels?: Array<{ name?: string }>;
          head?: { ref?: string };
          base?: { ref?: string };
        }>)
      : [];

    const mergedPrs = rawPrs
      .filter((pr) => Boolean(pr.merged_at))
      .sort(
        (a, b) =>
          new Date(b.merged_at ?? 0).getTime() - new Date(a.merged_at ?? 0).getTime() ||
          b.number - a.number,
      );

    const recentMergedPrs = mergedPrs.map((pr) => ({
      number: pr.number,
      title: pr.title,
      author: pr.user?.login ?? 'GitHub',
      headBranch: pr.head?.ref ?? 'feature',
      baseBranch: pr.base?.ref ?? selectedBranch,
      mergedAt: pr.merged_at ?? null,
      mergeCommitSha: pr.merge_commit_sha ?? null,
      htmlUrl: pr.html_url,
    }));

    const targetPrNumber =
      requestedPrNumber && Number.isFinite(requestedPrNumber)
        ? requestedPrNumber
        : recentMergedPrs[0]?.number ?? null;

    const latestPr =
      safePage === 1 && targetPrNumber
        ? await this.getPullRequestWithCommits(userId, repo.fullName, targetPrNumber)
        : null;

    const recentCommits = commitsAttempt.response.ok
      ? ((await commitsAttempt.response.json()) as Array<{
          sha: string;
          html_url: string;
          commit?: { message?: string; author?: { name?: string; date?: string } };
          author?: { login?: string } | null;
        }>).map((c) => ({
          sha: c.sha,
          shortSha: c.sha.slice(0, 7),
          message: c.commit?.message?.split('\n')[0] ?? c.sha.slice(0, 7),
          fullMessage: c.commit?.message ?? '',
          author: c.author?.login ?? c.commit?.author?.name ?? 'GitHub',
          date: c.commit?.author?.date ?? null,
          htmlUrl: c.html_url,
        }))
      : [];

    return {
      repositoryId: repo.id,
      projectId: repo.projectId,
      fullName: repo.fullName,
      defaultBranch: repo.defaultBranch,
      branches: refs.branches,
      tags: refs.tags,
      selectedBranch,
      page: safePage,
      hasMorePrs: rawPrs.length === 50,
      hasMoreCommits: recentCommits.length === 20,
      latestPr,
      recentMergedPrs,
      recentCommits,
    };
  }

  async getRepositoryPullRequests(
    userId: string,
    repositoryId: string,
    page = 1,
    state: 'all' | 'open' | 'closed' = 'all',
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const safePage = Math.max(1, Math.floor(page || 1));
    const url = githubEndpoints.pulls(repo.owner, repo.repo, {
      state,
      sort: 'created',
      direction: 'desc',
      perPage: 30,
      page: safePage,
    });
    const attempt = await this.fetchWithTokenFallback(userId, url);
    if (!attempt.response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        attempt.response,
        `loading pull requests for ${repo.fullName}`,
        repo.owner,
        Boolean(attempt.tokenUsed),
      );
      throw new BadRequestException(msg);
    }

    const prs = (await attempt.response.json()) as {
      number: number;
      title: string;
      state: string;
      merged_at?: string | null;
      html_url: string;
      created_at?: string;
      updated_at?: string;
      user?: { login?: string } | null;
      head?: { ref?: string };
      base?: { ref?: string };
    }[];

    const prChangedCounts = await this.enrichPullRequestsWithChangedFiles(
      userId,
      repo.owner,
      repo.repo,
      prs,
      repo.id,
    );

    for (const pr of prs) {
      const changedFilesCount = prChangedCounts.get(pr.number);
      await this.prisma.gitHubPullRequest.upsert({
        where: {
          repositoryId_prNumber: {
            repositoryId: repo.id,
            prNumber: pr.number,
          },
        },
        update: {
          title: pr.title,
          state: pr.merged_at ? 'merged' : pr.state,
          author: pr.user?.login ?? null,
          sourceBranch: pr.head?.ref ?? null,
          targetBranch: pr.base?.ref ?? null,
          htmlUrl: pr.html_url,
          ...(changedFilesCount !== undefined ? { changedFilesCount } : {}),
        },
        create: {
          repositoryId: repo.id,
          prNumber: pr.number,
          title: pr.title,
          state: pr.merged_at ? 'merged' : pr.state,
          author: pr.user?.login ?? null,
          sourceBranch: pr.head?.ref ?? null,
          targetBranch: pr.base?.ref ?? null,
          htmlUrl: pr.html_url,
          changedFilesCount: changedFilesCount ?? 0,
        },
      });
    }

    const items = prs
      .map((pr) => ({
        id: `${repo.id}-${pr.number}`,
        prNumber: pr.number,
        title: pr.title,
        state: pr.merged_at ? 'merged' : pr.state,
        author: pr.user?.login ?? null,
        sourceBranch: pr.head?.ref ?? null,
        targetBranch: pr.base?.ref ?? null,
        htmlUrl: pr.html_url,
        changedFilesCount: prChangedCounts.get(pr.number) ?? 0,
        mergedAt: pr.merged_at ?? null,
        createdAt: pr.created_at ?? null,
        updatedAt: pr.updated_at ?? new Date().toISOString(),
      }))
      .sort((a, b) => b.prNumber - a.prNumber);

    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      page: safePage,
      hasMore: prs.length === 30,
      pullRequests: items,
    };
  }

  async getRepositoryCommits(
    userId: string,
    repositoryId: string,
    page = 1,
    branch?: string | null,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const safePage = Math.max(1, Math.floor(page || 1));
    const targetBranch = branch?.trim() || repo.defaultBranch;
    const url = githubEndpoints.commits(repo.owner, repo.repo, {
      sha: targetBranch,
      perPage: 25,
      page: safePage,
    });
    const attempt = await this.fetchWithTokenFallback(userId, url);
    if (!attempt.response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        attempt.response,
        `loading commits for ${repo.fullName}`,
        repo.owner,
        Boolean(attempt.tokenUsed),
      );
      throw new BadRequestException(msg);
    }

    const rawCommits = (await attempt.response.json()) as Array<{
      sha: string;
      html_url: string;
      commit?: {
        message?: string;
        author?: { name?: string; email?: string; date?: string };
      };
      author?: { login?: string } | null;
    }>;

    const commits = rawCommits.map((c) => ({
      id: `${repo.id}-${c.sha}`,
      sha: c.sha,
      message: (c.commit?.message ?? '').slice(0, 1000),
      author: c.author?.login ?? c.commit?.author?.name ?? null,
      branch: targetBranch,
      htmlUrl: c.html_url,
      committedAt: c.commit?.author?.date ?? null,
    }));

    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      branch: targetBranch,
      page: safePage,
      hasMore: rawCommits.length === 25,
      commits,
    };
  }

  async getRepositoryWorkflowRuns(
    userId: string,
    repositoryId: string,
    page = 1,
    perPage = 15,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const safePage = Math.max(1, Math.floor(page || 1));
    const safePerPage = Math.min(30, Math.max(5, Math.floor(perPage || 15)));
    const url = githubEndpoints.runs(repo.owner, repo.repo, safePerPage, safePage);
    const attempt = await this.fetchWithTokenFallback(userId, url);
    if (!attempt.response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        attempt.response,
        `loading workflow runs for ${repo.fullName}`,
        repo.owner,
        Boolean(attempt.tokenUsed),
      );
      throw new BadRequestException(msg);
    }

    const runsJson = (await attempt.response.json()) as {
      workflow_runs?: Array<{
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
      }>;
    };

    const workflowRuns = (runsJson.workflow_runs ?? []).map((run) => ({
      id: `${repo.id}-${run.id}`,
      repositoryId: repo.id,
      githubRunId: String(run.id),
      name: run.name || 'Workflow',
      branch: run.head_branch ?? null,
      commitSha: run.head_sha ? run.head_sha.slice(0, 7) : null,
      event: run.event ?? null,
      status: run.status ?? 'unknown',
      conclusion: run.conclusion ?? null,
      htmlUrl: run.html_url,
      runNumber: run.run_number ?? null,
      startedAt: run.run_started_at ?? null,
    }));

    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      page: safePage,
      perPage: safePerPage,
      hasMore: workflowRuns.length === safePerPage,
      workflowRuns,
    };
  }

  async getRepositoryGitHubReleases(
    userId: string,
    repositoryId: string,
    page = 1,
  ) {
    const repo = await this.getRepositoryOrThrow(repositoryId);
    const safePage = Math.max(1, Math.floor(page || 1));
    const url = githubEndpoints.releases(repo.owner, repo.repo, {
      perPage: 20,
      page: safePage,
    });
    const attempt = await this.fetchWithTokenFallback(userId, url);
    if (!attempt.response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        attempt.response,
        `loading GitHub releases for ${repo.fullName}`,
        repo.owner,
        Boolean(attempt.tokenUsed),
      );
      throw new BadRequestException(msg);
    }

    const raw = (await attempt.response.json()) as Array<{
      id: number;
      tag_name: string;
      name?: string | null;
      body?: string | null;
      draft: boolean;
      prerelease: boolean;
      html_url: string;
      published_at?: string | null;
      created_at: string;
      target_commitish?: string | null;
      author?: { login?: string } | null;
    }>;

    const releases = raw
      .map((rel) => ({
        id: rel.id,
        tagName: rel.tag_name,
        name: rel.name?.trim() || rel.tag_name,
        body: rel.body ?? '',
        draft: Boolean(rel.draft),
        prerelease: Boolean(rel.prerelease),
        htmlUrl: rel.html_url,
        publishedAt: rel.published_at ?? rel.created_at,
        createdAt: rel.created_at,
        targetCommitish: rel.target_commitish ?? repo.defaultBranch,
        author: rel.author?.login ?? 'GitHub',
      }))
      .sort(
        (a, b) =>
          new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
      );

    return {
      repositoryId: repo.id,
      fullName: repo.fullName,
      page: safePage,
      hasMore: raw.length === 20,
      releases,
    };
  }

  async getBranchHeadSha(
    userId: string,
    fullName: string,
    branch: string,
  ): Promise<{ sha: string; htmlUrl: string; message: string; author: string } | null> {
    const [owner, repo] = fullName.split('/');
    if (!owner || !repo) return null;

    const { response } = await this.fetchWithTokenFallback(
      userId,
      githubEndpoints.branch(owner, repo, branch),
    );
    if (!response.ok) return null;
    const json = (await response.json()) as {
      commit?: {
        sha?: string;
        html_url?: string;
        commit?: { message?: string; author?: { name?: string } };
        author?: { login?: string } | null;
      };
    };
    const sha = json.commit?.sha;
    if (!sha) return null;
    return {
      sha,
      htmlUrl: json.commit?.html_url ?? `https://github.com/${fullName}/commit/${sha}`,
      message: json.commit?.commit?.message ?? 'Branch head update',
      author: json.commit?.author?.login ?? json.commit?.commit?.author?.name ?? 'GitHub',
    };
  }

  async enrichPushWithPullRequests(params: {
    userId: string;
    fullName: string;
    beforeSha?: string | null;
    afterSha?: string | null;
    branch: string;
    inlineCommits?: Array<{ sha: string; message: string; author: string; url?: string }>;
  }): Promise<{
    commits: Array<{ sha: string; message: string; author: string; url: string }>;
    pullRequests: Array<{
      number: number;
      title: string;
      body: string;
      author: string;
      labels: string[];
      htmlUrl: string;
      headBranch: string;
      baseBranch: string;
      commits: Array<{ sha: string; message: string; author: string }>;
    }>;
  }> {
    const [owner, repo] = params.fullName.split('/');
    if (!owner || !repo) {
      return { commits: [], pullRequests: [] };
    }

    let commits: Array<{ sha: string; message: string; author: string; url: string }> = (
      params.inlineCommits ?? []
    ).map((c) => ({
      sha: c.sha,
      message: c.message,
      author: c.author,
      url: c.url ?? `https://github.com/${params.fullName}/commit/${c.sha}`,
    }));

    const zeroSha = /^0+$/;
    if (
      params.beforeSha &&
      params.afterSha &&
      !zeroSha.test(params.beforeSha) &&
      params.beforeSha !== params.afterSha
    ) {
      const cmpRes = await this.fetchWithTokenFallback(
        params.userId,
        githubEndpoints.compare(owner, repo, params.beforeSha, params.afterSha),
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
        if (cmpJson.commits && cmpJson.commits.length > 0) {
          commits = cmpJson.commits.map((c) => ({
            sha: c.sha,
            message: c.commit?.message ?? '',
            author: c.author?.login ?? c.commit?.author?.name ?? 'GitHub',
            url: c.html_url,
          }));
        }
      }
    }

    const prNumbers = new Set<number>();
    for (const c of commits) {
      const mergeMatch = c.message.match(/Merge pull request #(\d+)/i);
      if (mergeMatch) prNumbers.add(Number(mergeMatch[1]));
      const squashMatch = c.message.match(/\(#(\d+)\)/);
      if (squashMatch) prNumbers.add(Number(squashMatch[1]));
    }

    // Also query GitHub /commits/{sha}/pulls for up to 8 recent commits in the push
    for (const c of commits.slice(0, 8)) {
      if (!c.sha || c.sha.length < 7) continue;
      const assocRes = await this.fetchWithTokenFallback(
        params.userId,
        githubEndpoints.commitPulls(owner, repo, c.sha),
      );
      if (assocRes.response.ok) {
        const list = (await assocRes.response.json()) as Array<{ number?: number }>;
        for (const item of list) {
          if (typeof item.number === 'number') prNumbers.add(item.number);
        }
      }
    }

    const pullRequests: Array<{
      number: number;
      title: string;
      body: string;
      author: string;
      labels: string[];
      htmlUrl: string;
      headBranch: string;
      baseBranch: string;
      commits: Array<{ sha: string; message: string; author: string }>;
    }> = [];

    for (const prNum of Array.from(prNumbers).slice(0, 10)) {
      const [prRes, prCommitsRes] = await Promise.all([
        this.fetchWithTokenFallback(params.userId, githubEndpoints.pull(owner, repo, prNum)),
        this.fetchWithTokenFallback(
          params.userId,
          githubEndpoints.pullCommits(owner, repo, prNum, 30),
        ),
      ]);
      if (!prRes.response.ok) continue;
      const prJson = (await prRes.response.json()) as {
        number: number;
        title: string;
        body?: string | null;
        html_url: string;
        user?: { login?: string } | null;
        labels?: Array<{ name?: string }>;
        head?: { ref?: string };
        base?: { ref?: string };
      };
      const prCommits = prCommitsRes.response.ok
        ? ((await prCommitsRes.response.json()) as Array<{
            sha: string;
            commit?: { message?: string; author?: { name?: string } };
            author?: { login?: string } | null;
          }>).map((pc) => ({
            sha: pc.sha.slice(0, 7),
            message: pc.commit?.message?.split('\n')[0] ?? pc.sha.slice(0, 7),
            author: pc.author?.login ?? pc.commit?.author?.name ?? 'GitHub',
          }))
        : [];

      pullRequests.push({
        number: prJson.number,
        title: prJson.title,
        body: prJson.body ?? '',
        author: prJson.user?.login ?? 'GitHub',
        labels: (prJson.labels ?? []).map((l) => l.name ?? '').filter(Boolean),
        htmlUrl: prJson.html_url,
        headBranch: prJson.head?.ref ?? 'feature',
        baseBranch: prJson.base?.ref ?? params.branch,
        commits: prCommits,
      });
    }

    return { commits, pullRequests };
  }

  async ensureGitHubWebhook(params: {
    userId: string;
    fullName: string;
    webhookUrl: string;
    secret?: string;
  }): Promise<{ ok: true; webhookId: string } | { ok: false; error: string }> {
    const [owner, repo] = params.fullName.split('/');
    if (!owner || !repo) return { ok: false, error: 'Invalid repository' };

    const hooksBase = githubEndpoints.hooks(owner, repo);
    const listRes = await this.fetchWithTokenFallback(
      params.userId,
      githubEndpoints.hooks(owner, repo, 30),
    );
    if (listRes.response.ok) {
      const hooks = (await listRes.response.json()) as Array<{
        id: number;
        config?: { url?: string };
      }>;
      const existing = hooks.find((h) => h.config?.url === params.webhookUrl);
      if (existing) {
        return { ok: true, webhookId: String(existing.id) };
      }
    }

    const createRes = await this.fetchWithTokenFallback(params.userId, hooksBase, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'web',
        active: true,
        events: [
          'push',
          'pull_request',
          'create',
          'delete',
          'release',
          'workflow_run',
          'issues',
        ],
        config: {
          url: params.webhookUrl,
          content_type: 'json',
          ...(params.secret ? { secret: params.secret } : {}),
        },
      }),
    });

    if (!createRes.response.ok) {
      const msg = await this.buildGitHubErrorMessage(
        createRes.response,
        'registering GitHub webhook',
        owner,
        Boolean(createRes.tokenUsed),
      );
      return { ok: false, error: msg };
    }
    const created = (await createRes.response.json()) as { id: number };
    return { ok: true, webhookId: String(created.id) };
  }

  async removeGitHubWebhook(params: {
    userId: string;
    fullName: string;
    webhookId: string;
  }) {
    const [owner, repo] = params.fullName.split('/');
    if (!owner || !repo) return;
    await this.fetchWithTokenFallback(
      params.userId,
      githubEndpoints.hook(owner, repo, params.webhookId),
      { method: 'DELETE' },
    );
  }

  async handleGitHubIntelligenceWebhook(params: {
    event: string;
    signatureHeader?: string;
    payload: Record<string, unknown>;
  }) {
    const secret = this.configService.get<string>('integrations.githubWebhookSecret')?.trim();
    if (secret) {
      if (!params.signatureHeader?.startsWith('sha256=')) {
        throw new UnauthorizedException('Missing GitHub webhook signature');
      }
      const expected = `sha256=${createHmac('sha256', secret)
        .update(JSON.stringify(params.payload))
        .digest('hex')}`;
      const a = Buffer.from(expected);
      const b = Buffer.from(params.signatureHeader);
      if (a.length !== b.length || !timingSafeEqual(a, b)) {
        throw new UnauthorizedException('Invalid GitHub webhook signature');
      }
    }

    const repoObj = params.payload.repository as { full_name?: string } | undefined;
    const fullName = repoObj?.full_name;
    if (!fullName) {
      return { ignored: true, reason: 'Missing repository.full_name' };
    }

    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { fullName },
      include: { project: { select: { id: true, name: true, ownerId: true } } },
    });
    if (!repo) {
      return { ignored: true, reason: `Repository ${fullName} not connected` };
    }

    const repoIntelligence = this.getRepoIntelligence();
    if (params.event === 'push' && repoIntelligence) {
      if (params.payload.deleted === true) {
        return { ignored: true, reason: 'Branch deletion ignored' };
      }
      const ref = typeof params.payload.ref === 'string' ? params.payload.ref : '';
      const branch = ref.replace(/^refs\/heads\//, '');
      const beforeSha = typeof params.payload.before === 'string' ? params.payload.before : null;
      const afterSha = typeof params.payload.after === 'string' ? params.payload.after : null;
      if (branch && branch !== repo.defaultBranch) {
        const branchResult = await repoIntelligence.syncBranchDiscoveredTests({
          repositoryId: repo.id,
          userId: repo.project.ownerId,
          branch,
          afterSha,
        });
        return {
          processed: true,
          event: 'push',
          branch,
          branchTestDiscoveryOnly: true,
          ...branchResult,
        };
      }
      const result = await repoIntelligence.indexRepository({
        repositoryId: repo.id,
        userId: repo.project.ownerId,
        mode: 'incremental',
        deep: false,
        branch: branch || repo.defaultBranch,
        beforeSha,
        afterSha,
      });
      return { processed: true, event: 'push', ...result };
    }

    if (
      (params.event === 'pull_request' ||
        params.event === 'workflow_run' ||
        params.event === 'issues' ||
        params.event === 'create' ||
        params.event === 'delete' ||
        params.event === 'release') &&
      repoIntelligence
    ) {
      const result = await repoIntelligence.indexRepository({
        repositoryId: repo.id,
        userId: repo.project.ownerId,
        mode: 'incremental',
        deep: false,
      });

      if (params.event === 'pull_request') {
        const prObj = params.payload.pull_request as
          | {
              number?: number;
              merged?: boolean;
              title?: string;
              body?: string | null;
              base?: { ref?: string };
              user?: { login?: string };
            }
          | undefined;
        if (typeof prObj?.number === 'number') {
          const repoWorkspace = this.getRepoWorkspace();
          if (repoWorkspace && repo.project.ownerId) {
            await repoWorkspace
              .analyzePullRequest(repo.project.ownerId, repo.id, prObj.number)
              .catch(() => undefined);
          }
          if (prObj.merged) {
            await this.prisma.document.updateMany({
              where: {
                repositoryId: repo.id,
                prNumber: prObj.number,
                syncStatus: 'PR_OPEN',
              },
              data: { syncStatus: 'SYNCED', prUpdatedAt: new Date() },
            });
            const targetBranch = prObj.base?.ref ?? repo.defaultBranch;
            await this.schedulerService
              ?.triggerAutomationEvent(
                {
                  eventType: 'PR_MERGED',
                  projectId: repo.project.id,
                  context: {
                    ProjectName: repo.project.name,
                    Repository: repo.fullName,
                    repositoryId: repo.id,
                    branch: targetBranch,
                    Branch: targetBranch,
                    prNumber: String(prObj.number),
                    prTitle: prObj.title ?? `PR #${prObj.number}`,
                    Author: prObj.user?.login ?? 'GitHub',
                    summary: (prObj.body ?? prObj.title ?? '').slice(0, 400),
                    status: 'succeeded',
                  },
                },
                repo.project.ownerId ?? undefined,
              )
              .catch(() => undefined);
          }
        }
      }

      if (params.event === 'workflow_run') {
        const action = typeof params.payload.action === 'string' ? params.payload.action : '';
        const wfObj = params.payload.workflow_run as
          | {
              name?: string;
              conclusion?: string | null;
              head_branch?: string | null;
              html_url?: string;
            }
          | undefined;
        if (action === 'completed' && wfObj) {
          const conclusion = (wfObj.conclusion ?? '').toLowerCase();
          const succeeded = conclusion === 'success';
          const branch = wfObj.head_branch ?? repo.defaultBranch;
          const wfName = wfObj.name ?? 'CI Workflow';
          const isQaWorkflow = /\b(test|qa|e2e|playwright|vitest|jest|pytest)\b/i.test(wfName);

          await this.schedulerService
            ?.triggerAutomationEvent(
              {
                eventType: succeeded ? 'DEPLOYMENT_SUCCEEDED' : 'DEPLOYMENT_FAILED',
                projectId: repo.project.id,
                context: {
                  ProjectName: repo.project.name,
                  Repository: repo.fullName,
                  repositoryId: repo.id,
                  branch,
                  Branch: branch,
                  environment: branch === 'main' || branch === 'master' ? 'production' : branch,
                  status: succeeded ? 'succeeded' : 'failed',
                  summary: `${wfName} finished with status "${conclusion || 'completed'}" (${wfObj.html_url ?? ''})`,
                },
              },
              repo.project.ownerId ?? undefined,
            )
            .catch(() => undefined);

          if (isQaWorkflow) {
            await this.schedulerService
              ?.triggerAutomationEvent(
                {
                  eventType: 'QA_COMPLETED',
                  projectId: repo.project.id,
                  context: {
                    ProjectName: repo.project.name,
                    Repository: repo.fullName,
                    repositoryId: repo.id,
                    branch,
                    Branch: branch,
                    status: succeeded ? 'passed' : 'failed',
                    summary: `${wfName} test workflow ${succeeded ? 'passed' : 'failed'} on ${branch}`,
                  },
                },
                repo.project.ownerId ?? undefined,
              )
              .catch(() => undefined);
          }
        }
      }

      if (params.event === 'release') {
        const action = typeof params.payload.action === 'string' ? params.payload.action : '';
        const relObj = params.payload.release as
          | { tag_name?: string; name?: string; body?: string; target_commitish?: string }
          | undefined;
        if (action === 'published' && relObj) {
          await this.schedulerService
            ?.triggerAutomationEvent(
              {
                eventType: 'RELEASE_CREATED',
                projectId: repo.project.id,
                context: {
                  ProjectName: repo.project.name,
                  Repository: repo.fullName,
                  repositoryId: repo.id,
                  branch: relObj.target_commitish ?? repo.defaultBranch,
                  Branch: relObj.target_commitish ?? repo.defaultBranch,
                  Version: relObj.tag_name ?? relObj.name ?? 'release',
                  summary: (relObj.body ?? relObj.name ?? '').slice(0, 400),
                  status: 'succeeded',
                },
              },
              repo.project.ownerId ?? undefined,
            )
            .catch(() => undefined);
        }
      }

      return { processed: true, event: params.event, ...result };
    }

    return { ignored: true, reason: `Event ${params.event} ignored` };
  }
}
