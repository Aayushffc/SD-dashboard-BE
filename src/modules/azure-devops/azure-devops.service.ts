import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../database/prisma.service.js';
import { SchedulerService } from '../scheduler/scheduler.service.js';
import type {
  AzureAuthSource,
  AzureConnectDto,
  AzureDiscoverDto,
} from './dto/azure-devops.dto.js';

const AZURE_OAUTH_PROVIDER = 'azure-devops-oauth';
// Official Microsoft Entra ID resource App ID for Azure DevOps Services
const AZURE_DEVOPS_SCOPE =
  '499b84ac-1321-427f-aa17-267ca6975798/.default offline_access openid profile email';

interface AzureOAuthStatePayload {
  sub: string;
  purpose: 'azure-oauth';
  returnTo?: string;
}

interface AzureAuthCandidate {
  source: 'explicit-pat' | 'oauth' | 'env-pat';
  headerValue: string;
  rawToken: string;
}

function fieldString(val: unknown, fallback: string): string {
  return typeof val === 'string' && val.length > 0 ? val : fallback;
}

function sanitizeReturnTo(raw?: string): string {
  if (raw && raw.startsWith('/') && !raw.startsWith('//')) {
    return raw;
  }
  return '/projects';
}

function decodeJwtClaims(jwtToken?: string): Record<string, unknown> | null {
  if (!jwtToken) return null;
  const parts = jwtToken.split('.');
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export interface AzureSyncJobStatus {
  status: 'idle' | 'syncing' | 'completed' | 'failed';
  syncedCount: number;
  totalCount: number;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
}

@Injectable()
export class AzureDevopsService {
  private readonly logger = new Logger(AzureDevopsService.name);
  private readonly syncJobs = new Map<string, AzureSyncJobStatus>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly jwtService: JwtService,
    @Optional()
    private readonly schedulerService?: SchedulerService,
  ) {}

  private getOAuthConfig() {
    const clientId =
      this.configService.get<string>('integrations.azureClientId')?.trim() || '';
    const clientSecret =
      this.configService.get<string>('integrations.azureClientSecret')?.trim() || '';
    const tenantId =
      this.configService.get<string>('integrations.azureTenantId')?.trim() || 'common';
    const redirectUri =
      this.configService.get<string>('integrations.azureOAuthRedirectUri')?.trim() ||
      'http://localhost:4000/api/azure-devops/oauth/callback';
    const frontendUrl =
      this.configService.get<string>('frontendUrl') || 'http://localhost:3000';

    return {
      clientId,
      clientSecret,
      tenantId,
      redirectUri,
      frontendUrl,
      configured: Boolean(clientId && clientSecret),
    };
  }

  private patAuthHeader(pat: string): string {
    return `Basic ${Buffer.from(`:${pat}`).toString('base64')}`;
  }

  private buildHeaders(authHeaderValue: string): Record<string, string> {
    return {
      Authorization: authHeaderValue,
      Accept: 'application/json',
      'X-TFS-FedAuthRedirect': 'Suppress',
    };
  }

  private async refreshAccountTokenIfNeeded(account: {
    provider: string;
    providerAccountId: string;
    access_token: string | null;
    refresh_token: string | null;
    expires_at: number | null;
  }): Promise<string | null> {
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      account.access_token &&
      (!account.expires_at || account.expires_at - 120 > nowSec)
    ) {
      return account.access_token;
    }

    if (!account.refresh_token) {
      return account.access_token;
    }

    const cfg = this.getOAuthConfig();
    if (!cfg.configured) {
      return account.access_token;
    }

    try {
      const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`;
      const params = new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: account.refresh_token,
        scope: AZURE_DEVOPS_SCOPE,
      });

      const res = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
      if (!res.ok) {
        return account.access_token;
      }

      const json = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (!json.access_token) {
        return account.access_token;
      }

      const nextExpiresAt = json.expires_in
        ? Math.floor(Date.now() / 1000) + json.expires_in
        : account.expires_at;

      await this.prisma.account.update({
        where: {
          provider_providerAccountId: {
            provider: account.provider,
            providerAccountId: account.providerAccountId,
          },
        },
        data: {
          access_token: json.access_token,
          refresh_token: json.refresh_token ?? account.refresh_token,
          expires_at: nextExpiresAt,
        },
      });

      return json.access_token;
    } catch {
      return account.access_token;
    }
  }

  private async getAuthCandidates(
    userId: string,
    explicitPat?: string | null,
    authSource: AzureAuthSource = 'auto',
  ): Promise<AzureAuthCandidate[]> {
    const candidates: AzureAuthCandidate[] = [];
    const seen = new Set<string>();

    const push = (
      source: AzureAuthCandidate['source'],
      headerValue: string,
      rawToken: string,
    ) => {
      if (!seen.has(headerValue)) {
        seen.add(headerValue);
        candidates.push({ source, headerValue, rawToken });
      }
    };

    if (explicitPat?.trim()) {
      const pat = explicitPat.trim();
      push('explicit-pat', this.patAuthHeader(pat), pat);
    }

    if (authSource !== 'env-pat') {
      const oauthAccounts = await this.prisma.account.findMany({
        where: {
          userId,
          provider: { in: [AZURE_OAUTH_PROVIDER, 'microsoft-entra-id'] },
          access_token: { not: null },
        },
        orderBy: { updatedAt: 'desc' },
        select: {
          provider: true,
          providerAccountId: true,
          access_token: true,
          refresh_token: true,
          expires_at: true,
        },
      });

      for (const acc of oauthAccounts) {
        const freshToken = await this.refreshAccountTokenIfNeeded(acc);
        if (freshToken) {
          push('oauth', `Bearer ${freshToken}`, freshToken);
        }
      }
    }

    if (authSource !== 'oauth') {
      const envPat = this.configService.get<string>('integrations.azureDevOpsPat')?.trim();
      if (envPat) {
        push('env-pat', this.patAuthHeader(envPat), envPat);
      }
    }

    return candidates;
  }

  private async fetchWithAuthFallback(
    userId: string,
    url: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: string;
      explicitPat?: string | null;
      authSource?: AzureAuthSource;
    } = {},
  ): Promise<{ response: Response; authHeaderUsed: string | null }> {
    const authSource = options.authSource ?? 'auto';
    const candidates = await this.getAuthCandidates(
      userId,
      options.explicitPat,
      authSource,
    );
    if (candidates.length === 0) {
      if (authSource === 'env-pat') {
        throw new BadRequestException(
          'App PAT (AZURE_DEVOPS_PAT) is not configured on the backend.',
        );
      }
      if (authSource === 'oauth') {
        throw new BadRequestException(
          'No Azure OAuth account is connected. Connect Azure Auth or switch to App PAT (.env).',
        );
      }
      throw new BadRequestException(
        'Connect Azure Auth (OAuth), provide an Azure DevOps PAT, or set AZURE_DEVOPS_PAT on the backend.',
      );
    }

    let lastRes: Response | null = null;
    let lastHeader: string | null = null;

    for (const candidate of candidates) {
      const res = await fetch(url, {
        method: options.method ?? 'GET',
        headers: {
          ...this.buildHeaders(candidate.headerValue),
          ...options.headers,
        },
        body: options.body,
      });
      lastRes = res;
      lastHeader = candidate.headerValue;

      const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
      if (res.ok && contentType.includes('application/json')) {
        return { response: res, authHeaderUsed: candidate.headerValue };
      }

      if (res.status !== 401 && res.status !== 403 && res.status !== 203 && contentType.includes('application/json')) {
        return { response: res, authHeaderUsed: candidate.headerValue };
      }
    }

    return {
      response: lastRes as Response,
      authHeaderUsed: lastHeader,
    };
  }

  private async parseAzureJson<T>(res: Response, context: string): Promise<T> {
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const raw = await res.text();

    if (
      res.status === 203 ||
      !res.ok ||
      !contentType.includes('application/json') ||
      raw.trimStart().startsWith('<')
    ) {
      throw new BadRequestException(
        `Azure DevOps rejected authentication or returned HTML (${res.status}) while ${context}. Connect Azure Auth or verify your organization name and PAT.`,
      );
    }

    return JSON.parse(raw) as T;
  }

  private readonly orgCache = new Map<string, { orgs: string[]; expiresAt: number }>();

  private async fetchAzureOrganizations(bearerToken: string): Promise<string[]> {
    const now = Date.now();
    const cached = this.orgCache.get(bearerToken);
    if (cached && cached.expiresAt > now) {
      return cached.orgs;
    }

    try {
      const profileRes = await fetch(
        'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1',
        {
          headers: this.buildHeaders(`Bearer ${bearerToken}`),
          signal: AbortSignal.timeout(4500),
        },
      );
      if (!profileRes.ok) return [];
      const profile = (await profileRes.json()) as { id?: string };
      if (!profile.id) return [];

      const accountsRes = await fetch(
        `https://app.vssps.visualstudio.com/_apis/accounts?memberId=${encodeURIComponent(profile.id)}&api-version=7.1`,
        {
          headers: this.buildHeaders(`Bearer ${bearerToken}`),
          signal: AbortSignal.timeout(4500),
        },
      );
      if (!accountsRes.ok) return [];
      const accountsJson = (await accountsRes.json()) as {
        value?: Array<{ accountName?: string }>;
      };
      const list = (accountsJson.value ?? [])
        .map((a) => a.accountName)
        .filter((v): v is string => Boolean(v))
        .sort((a, b) => a.localeCompare(b));
      this.orgCache.set(bearerToken, { orgs: list, expiresAt: now + 60_000 });
      return list;
    } catch {
      return [];
    }
  }

  async getOAuthSummary(userId: string) {
    const oauthStatus = await this.getOAuthStatus(userId);
    return {
      oauthStatus,
      hasEnvPat: Boolean(this.configService.get<string>('integrations.azureDevOpsPat')),
      defaultOrganization:
        this.configService.get<string>('integrations.azureDevOpsOrg')?.trim() ||
        oauthStatus.organizations[0] ||
        '',
    };
  }

  async getOAuthStatus(userId: string) {
    const cfg = this.getOAuthConfig();
    const accounts = await this.prisma.account.findMany({
      where: {
        userId,
        provider: AZURE_OAUTH_PROVIDER,
        access_token: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      select: {
        provider: true,
        providerAccountId: true,
        session_state: true,
        scope: true,
        access_token: true,
        refresh_token: true,
        expires_at: true,
        updatedAt: true,
      },
    });

    const connectedAccounts = await Promise.all(
      accounts.map(async (acc) => {
        const freshToken = await this.refreshAccountTokenIfNeeded(acc);
        const organizations = freshToken
          ? await this.fetchAzureOrganizations(freshToken)
          : [];
        return {
          id: `${acc.provider}::${acc.providerAccountId}`,
          username: acc.session_state ?? acc.providerAccountId,
          scopes: acc.scope ?? null,
          organizations,
          updatedAt: acc.updatedAt,
        };
      }),
    );

    const allOrgs = Array.from(
      new Set(connectedAccounts.flatMap((a) => a.organizations)),
    ).sort((a, b) => a.localeCompare(b));

    return {
      oauthConfigured: cfg.configured,
      connected: connectedAccounts.length > 0,
      azureUsername: connectedAccounts[0]?.username ?? null,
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
        'Azure OAuth is not configured on the backend. Set AZURE_CLIENT_ID and AZURE_CLIENT_SECRET.',
      );
    }

    const secret = this.configService.get<string>('auth.jwtSecret');
    const state = await this.jwtService.signAsync(
      {
        sub: userId,
        purpose: 'azure-oauth',
        returnTo: sanitizeReturnTo(returnTo),
      } satisfies AzureOAuthStatePayload,
      { secret, expiresIn: '10m' },
    );

    const params = new URLSearchParams({
      client_id: cfg.clientId,
      response_type: 'code',
      redirect_uri: cfg.redirectUri,
      response_mode: 'query',
      scope: AZURE_DEVOPS_SCOPE,
      state,
      prompt: 'select_account',
    });

    return {
      url: `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/authorize?${params.toString()}`,
    };
  }

  async handleOAuthCallback(
    code: string | undefined,
    state: string | undefined,
    errorParam: string | undefined,
    errorDescription: string | undefined,
  ): Promise<string> {
    const cfg = this.getOAuthConfig();
    let returnTo = '/projects';

    const secret = this.configService.get<string>('auth.jwtSecret');
    let payload: AzureOAuthStatePayload | null = null;
    if (state) {
      try {
        const parsed = await this.jwtService.verifyAsync<AzureOAuthStatePayload>(
          state,
          { secret },
        );
        if (parsed.purpose === 'azure-oauth' && parsed.sub) {
          payload = parsed;
          returnTo = sanitizeReturnTo(parsed.returnTo);
        }
      } catch {
        payload = null;
      }
    }

    const baseRedirect = `${cfg.frontendUrl}${returnTo}`;
    const sep = baseRedirect.includes('?') ? '&' : '?';

    if (errorParam) {
      return `${baseRedirect}${sep}azure_error=${encodeURIComponent(errorDescription || errorParam)}`;
    }

    if (!code || !payload) {
      return `${baseRedirect}${sep}azure_error=${encodeURIComponent('Expired or invalid Azure OAuth state')}`;
    }

    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`;
    const tokenRes = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: cfg.redirectUri,
        scope: AZURE_DEVOPS_SCOPE,
      }).toString(),
    });

    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      scope?: string;
      id_token?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !tokenJson.access_token) {
      return `${baseRedirect}${sep}azure_error=${encodeURIComponent(
        tokenJson.error_description ?? 'Azure OAuth token exchange failed',
      )}`;
    }

    let accountId = '';
    let displayLabel = '';

    try {
      const profileRes = await fetch(
        'https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1',
        { headers: this.buildHeaders(`Bearer ${tokenJson.access_token}`) },
      );
      if (profileRes.ok) {
        const profile = (await profileRes.json()) as {
          id?: string;
          emailAddress?: string;
          displayName?: string;
        };
        accountId = profile.id ?? '';
        displayLabel = profile.emailAddress || profile.displayName || '';
      }
    } catch {
      // fallback to id_token claims below
    }

    const claims = decodeJwtClaims(tokenJson.id_token);
    if (!accountId && claims) {
      accountId = String(claims.oid || claims.sub || '');
    }
    if (!displayLabel && claims) {
      displayLabel = String(
        claims.preferred_username || claims.email || claims.name || accountId,
      );
    }

    if (!accountId) {
      return `${baseRedirect}${sep}azure_error=${encodeURIComponent('Could not determine Azure account identity')}`;
    }

    const expiresAt = tokenJson.expires_in
      ? Math.floor(Date.now() / 1000) + tokenJson.expires_in
      : null;

    await this.prisma.account.upsert({
      where: {
        provider_providerAccountId: {
          provider: AZURE_OAUTH_PROVIDER,
          providerAccountId: accountId,
        },
      },
      update: {
        userId: payload.sub,
        access_token: tokenJson.access_token,
        refresh_token: tokenJson.refresh_token ?? undefined,
        expires_at: expiresAt,
        token_type: tokenJson.token_type ?? 'Bearer',
        scope: tokenJson.scope ?? AZURE_DEVOPS_SCOPE,
        session_state: displayLabel || accountId,
      },
      create: {
        userId: payload.sub,
        type: 'oauth',
        provider: AZURE_OAUTH_PROVIDER,
        providerAccountId: accountId,
        access_token: tokenJson.access_token,
        refresh_token: tokenJson.refresh_token ?? null,
        expires_at: expiresAt,
        token_type: tokenJson.token_type ?? 'Bearer',
        scope: tokenJson.scope ?? AZURE_DEVOPS_SCOPE,
        session_state: displayLabel || accountId,
      },
    });

    this.orgCache.clear();
    return `${baseRedirect}${sep}azure=connected`;
  }

  async removeConnectedAccount(userId: string, compositeId: string) {
    const [provider, ...rest] = compositeId.split('::');
    const providerAccountId = rest.join('::');
    if (!provider || !providerAccountId) {
      throw new BadRequestException('Invalid Azure account identifier.');
    }

    await this.prisma.account.deleteMany({
      where: {
        userId,
        provider,
        providerAccountId,
      },
    });

    this.orgCache.clear();
    return { removed: true };
  }

  async listWorkspace(userId?: string) {
    const [connections, workItems, projects, briefs, oauthStatus] = await Promise.all([
      this.prisma.azureDevOpsConnection.findMany({
        orderBy: { updatedAt: 'desc' },
        include: {
          project: { select: { id: true, code: true, name: true } },
        },
      }),
      this.prisma.azureWorkItem.findMany({
        orderBy: [{ externalId: 'desc' }],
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
      userId ? this.getOAuthStatus(userId) : Promise.resolve(null),
    ]);

    return {
      connections,
      workItems,
      projects,
      briefs,
      hasEnvPat: Boolean(this.configService.get<string>('integrations.azureDevOpsPat')),
      defaultOrganization:
        this.configService.get<string>('integrations.azureDevOpsOrg')?.trim() ||
        oauthStatus?.organizations?.[0] ||
        '',
      oauthStatus,
    };
  }

  async discoverProjects(userId: string, dto: AzureDiscoverDto) {
    const org = dto.organization.trim();
    const url = `https://dev.azure.com/${encodeURIComponent(org)}/_apis/projects?api-version=7.1&$top=100`;
    const { response: res } = await this.fetchWithAuthFallback(userId, url, {
      explicitPat: dto.pat,
      authSource: dto.authSource,
    });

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

  async getSyncStatus(projectId: string): Promise<AzureSyncJobStatus> {
    const active = this.syncJobs.get(projectId);
    if (active) {
      return active;
    }
    const conn = await this.prisma.azureDevOpsConnection.findUnique({
      where: { projectId },
      select: { workItemCount: true, lastSyncedAt: true },
    });
    return {
      status: 'idle',
      syncedCount: conn?.workItemCount ?? 0,
      totalCount: conn?.workItemCount ?? 0,
      error: null,
      startedAt: null,
      completedAt: conn?.lastSyncedAt ? conn.lastSyncedAt.toISOString() : null,
    };
  }

  async connectAndSync(userId: string, dto: AzureConnectDto) {
    const organization = dto.organization.trim();
    const azureProject = dto.azureProject.trim();

    const hubProject = await this.requireHubProject(dto.projectId);

    const previousConn = await this.prisma.azureDevOpsConnection.findUnique({
      where: { projectId: hubProject.id },
      select: { organization: true, azureProject: true },
    });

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

    const candidates = await this.getAuthCandidates(
      userId,
      dto.pat,
      dto.authSource,
    );
    if (candidates.length === 0) {
      if (dto.authSource === 'env-pat') {
        throw new BadRequestException(
          'App PAT (AZURE_DEVOPS_PAT) is not configured on the backend.',
        );
      }
      if (dto.authSource === 'oauth') {
        throw new BadRequestException(
          'No Azure OAuth account is connected. Connect Azure Auth or switch to App PAT (.env).',
        );
      }
      return {
        queued: false,
        syncedCount: 0,
        reposCount: 0,
        pipelinesCount: 0,
        iterationsCount: 0,
        projectId: hubProject.id,
        projectCode: hubProject.code,
        projectName: hubProject.name,
        message:
          'Connection saved. Connect Azure Auth or provide an Azure DevOps PAT to pull work items.',
      };
    }

    if (dto.background) {
      const current = this.syncJobs.get(hubProject.id);
      if (current?.status === 'syncing') {
        return {
          queued: true,
          syncedCount: current.syncedCount,
          totalCount: current.totalCount,
          reposCount: 0,
          pipelinesCount: 0,
          iterationsCount: 0,
          projectId: hubProject.id,
          projectCode: hubProject.code,
          projectName: hubProject.name,
          message: 'Azure Boards sync is already running in the background.',
        };
      }

      this.syncJobs.set(hubProject.id, {
        status: 'syncing',
        syncedCount: 0,
        totalCount: 0,
        error: null,
        startedAt: new Date().toISOString(),
        completedAt: null,
      });

      void this.executeAzureBoardSync({
        userId,
        hubProject,
        organization,
        azureProject,
        dto,
        candidates,
      }).catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : 'Azure DevOps background sync failed';
        this.logger.warn(
          `Azure Boards background sync failed for ${hubProject.code}: ${message}`,
        );
        const existing = this.syncJobs.get(hubProject.id);
        this.syncJobs.set(hubProject.id, {
          status: 'failed',
          syncedCount: existing?.syncedCount ?? 0,
          totalCount: existing?.totalCount ?? 0,
          error: message,
          startedAt: existing?.startedAt ?? new Date().toISOString(),
          completedAt: new Date().toISOString(),
        });
      });

      return {
        queued: true,
        syncedCount: 0,
        totalCount: 0,
        reposCount: 0,
        pipelinesCount: 0,
        iterationsCount: 0,
        projectId: hubProject.id,
        projectCode: hubProject.code,
        projectName: hubProject.name,
        message: 'Azure Boards sync started in background.',
      };
    }

    return this.executeAzureBoardSync({
      userId,
      hubProject,
      organization,
      azureProject,
      dto,
      candidates,
    });
  }

  private async executeAzureBoardSync(params: {
    userId: string;
    hubProject: { id: string; code: string; name: string };
    organization: string;
    azureProject: string;
    dto: AzureConnectDto;
    candidates: AzureAuthCandidate[];
  }) {
    const { userId, hubProject, organization, azureProject, dto, candidates } = params;
    const baseProjUrl = `https://dev.azure.com/${encodeURIComponent(
      organization,
    )}/${encodeURIComponent(azureProject)}`;

    const { response: wiqlRes, authHeaderUsed } = await this.fetchWithAuthFallback(
      userId,
      `${baseProjUrl}/_apis/wit/wiql?api-version=7.1&$top=10000`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query:
            'SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project ORDER BY [System.ChangedDate] DESC',
        }),
        explicitPat: dto.pat,
        authSource: dto.authSource,
      },
    );

    const wiqlData = await this.parseAzureJson<{ workItems?: { id: number }[] }>(
      wiqlRes,
      `querying work items in "${organization}/${azureProject}"`,
    );
    const ids = (wiqlData.workItems ?? []).map((w) => w.id);
    const headers = this.buildHeaders(authHeaderUsed ?? candidates[0].headerValue);

    const activeJob = this.syncJobs.get(hubProject.id);
    if (activeJob?.status === 'syncing') {
      this.syncJobs.set(hubProject.id, { ...activeJob, totalCount: ids.length });
    }

    const typeCounts: Record<string, number> = {};
    const stateCounts: Record<string, number> = {};
    let processedCount = 0;

    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      const batchUrl = `${baseProjUrl}/_apis/wit/workitems?ids=${chunk.join(
        ',',
      )}&fields=System.Id,System.Title,System.WorkItemType,System.State,System.AssignedTo,Microsoft.VSTS.Common.Priority,System.AreaPath,System.IterationPath&api-version=7.1`;

      const itemsRes = await fetch(batchUrl, {
        headers,
        signal: AbortSignal.timeout(30_000),
      });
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

      processedCount += upsertInputs.length;
      const currentJob = this.syncJobs.get(hubProject.id);
      if (currentJob?.status === 'syncing') {
        this.syncJobs.set(hubProject.id, {
          ...currentJob,
          syncedCount: processedCount,
          totalCount: ids.length,
        });
      }
    }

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

    const savedConn = await this.prisma.azureDevOpsConnection.update({
      where: { projectId: hubProject.id },
      data: { lastSyncedAt: new Date(), workItemCount: ids.length },
      select: { id: true },
    });

    const readyForQaCount = stateCounts['Ready for QA'] ?? 0;
    if (readyForQaCount > 0) {
      await this.schedulerService
        ?.triggerAutomationEvent(
          {
            eventType: 'TICKET_READY_FOR_QA',
            projectId: hubProject.id,
            context: {
              ProjectName: hubProject.name,
              azureConnectionId: savedConn.id,
              AzureBoard: `${organization}/${azureProject}`,
              summary: `${readyForQaCount} Azure Boards item(s) in "Ready for QA" (${organization}/${azureProject}).`,
              status: 'succeeded',
            },
          },
          userId,
        )
        .catch(() => undefined);
    }

    const finishJob = this.syncJobs.get(hubProject.id);
    if (finishJob?.status === 'syncing') {
      this.syncJobs.set(hubProject.id, {
        ...finishJob,
        status: 'completed',
        syncedCount: ids.length,
        totalCount: ids.length,
        completedAt: new Date().toISOString(),
      });
    }

    return {
      queued: false,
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

  async getWorkItemDetail(userId: string, workItemId: string) {
    const item = await this.prisma.azureWorkItem.findUnique({
      where: { id: workItemId },
      include: {
        project: {
          select: {
            id: true,
            code: true,
            name: true,
            azureConnection: {
              select: { id: true, organization: true, azureProject: true },
            },
          },
        },
      },
    });
    if (!item) {
      throw new NotFoundException('Azure DevOps work item not found');
    }

    const conn = item.project.azureConnection;
    const baseResponse = {
      id: item.id,
      externalId: item.externalId,
      title: item.title,
      workItemType: item.workItemType,
      state: item.state,
      assignedTo: item.assignedTo,
      priority: item.priority,
      url: item.url,
      projectId: item.projectId,
      projectCode: item.project.code,
      projectName: item.project.name,
      organization: conn?.organization ?? null,
      azureProject: conn?.azureProject ?? null,
      liveSynced: false,
      descriptionHtml: null as string | null,
      acceptanceCriteriaHtml: null as string | null,
      reproStepsHtml: null as string | null,
      areaPath: null as string | null,
      iterationPath: null as string | null,
      tags: [] as string[],
      reason: null as string | null,
      createdBy: null as string | null,
      createdDate: null as string | null,
      changedDate: null as string | null,
      commentCount: null as number | null,
      parentExternalId: null as number | null,
      liveError: null as string | null,
    };

    if (!conn) {
      return {
        ...baseResponse,
        liveError: 'No Azure DevOps connection found for this project.',
      };
    }

    const url = `https://dev.azure.com/${encodeURIComponent(conn.organization)}/${encodeURIComponent(
      conn.azureProject,
    )}/_apis/wit/workitems/${item.externalId}?$expand=relations&api-version=7.1`;

    try {
      const { response } = await this.fetchWithAuthFallback(userId, url);
      if (!response.ok) {
        return {
          ...baseResponse,
          liveError: `Azure DevOps returned ${response.status} while loading full item details.`,
        };
      }

      const raw = (await response.json()) as {
        id: number;
        fields?: Record<string, unknown>;
        relations?: Array<{ rel?: string; url?: string }>;
        _links?: { html?: { href?: string } };
      };
      const fields = raw.fields ?? {};
      const parentRel = (raw.relations ?? []).find(
        (r) => r.rel === 'System.LinkTypes.Hierarchy-Reverse' && r.url,
      );
      const parentMatch = parentRel?.url?.match(/\/workItems\/(\d+)$/i);
      const assignedObj = fields['System.AssignedTo'] as
        | { displayName?: string }
        | undefined;
      const createdByObj = fields['System.CreatedBy'] as
        | { displayName?: string }
        | undefined;
      const rawTags =
        typeof fields['System.Tags'] === 'string' ? fields['System.Tags'] : '';

      return {
        ...baseResponse,
        title: fieldString(fields['System.Title'], item.title),
        workItemType: fieldString(fields['System.WorkItemType'], item.workItemType),
        state: fieldString(fields['System.State'], item.state),
        assignedTo: assignedObj?.displayName ?? item.assignedTo,
        priority:
          typeof fields['Microsoft.VSTS.Common.Priority'] === 'number'
            ? (fields['Microsoft.VSTS.Common.Priority'] as number)
            : item.priority,
        url: raw._links?.html?.href ?? item.url,
        liveSynced: true,
        descriptionHtml:
          typeof fields['System.Description'] === 'string'
            ? fields['System.Description']
            : null,
        acceptanceCriteriaHtml:
          typeof fields['Microsoft.VSTS.Common.AcceptanceCriteria'] === 'string'
            ? fields['Microsoft.VSTS.Common.AcceptanceCriteria']
            : null,
        reproStepsHtml:
          typeof fields['Microsoft.VSTS.TCM.ReproSteps'] === 'string'
            ? fields['Microsoft.VSTS.TCM.ReproSteps']
            : null,
        areaPath:
          typeof fields['System.AreaPath'] === 'string'
            ? fields['System.AreaPath']
            : null,
        iterationPath:
          typeof fields['System.IterationPath'] === 'string'
            ? fields['System.IterationPath']
            : null,
        tags: rawTags
          .split(';')
          .map((t) => t.trim())
          .filter(Boolean),
        reason:
          typeof fields['System.Reason'] === 'string' ? fields['System.Reason'] : null,
        createdBy: createdByObj?.displayName ?? null,
        createdDate:
          typeof fields['System.CreatedDate'] === 'string'
            ? fields['System.CreatedDate']
            : null,
        changedDate:
          typeof fields['System.ChangedDate'] === 'string'
            ? fields['System.ChangedDate']
            : null,
        commentCount:
          typeof fields['System.CommentCount'] === 'number'
            ? (fields['System.CommentCount'] as number)
            : null,
        parentExternalId: parentMatch ? Number(parentMatch[1]) : null,
      };
    } catch {
      return {
        ...baseResponse,
        liveError: 'Unable to reach Azure DevOps for live work item details.',
      };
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

  async createWorkItemsFromAiTickets(
    userId: string,
    dto: {
      azureConnectionId: string;
      tickets: {
        ref: string;
        parentRef?: string;
        workItemType: string;
        layer?: string;
        title: string;
        description?: string;
        acceptanceCriteria?: string;
        priority?: number;
        effort?: number | null;
        tags?: string;
        relevantFiles?: string[];
      }[];
    },
  ) {
    const conn = await this.prisma.azureDevOpsConnection.findUnique({
      where: { id: dto.azureConnectionId },
      select: {
        id: true,
        projectId: true,
        organization: true,
        azureProject: true,
      },
    });
    if (!conn) {
      throw new NotFoundException('Selected Azure DevOps connection not found.');
    }

    const baseProjUrl = `https://dev.azure.com/${encodeURIComponent(
      conn.organization,
    )}/${encodeURIComponent(conn.azureProject)}`;

    // Discover valid work item types & supported fields for this Azure project
    const { response: typesRes, authHeaderUsed } = await this.fetchWithAuthFallback(
      userId,
      `${baseProjUrl}/_apis/wit/workitemtypes?api-version=7.1`,
    );
    const typesJson = await this.parseAzureJson<{
      value?: {
        name: string;
        fields?: { referenceName?: string }[];
      }[];
    }>(
      typesRes,
      `reading work item types in "${conn.organization}/${conn.azureProject}"`,
    );

    const typeCatalog = new Map<string, { name: string; fields: Set<string> }>();
    for (const itemType of typesJson.value ?? []) {
      const fields = new Set<string>(
        (itemType.fields ?? [])
          .map((f) => f.referenceName)
          .filter((r): r is string => Boolean(r)),
      );
      typeCatalog.set(itemType.name.toLowerCase(), { name: itemType.name, fields });
    }

    const resolveWorkItemType = (requested: string) => {
      const lower = requested.trim().toLowerCase();
      const exact = typeCatalog.get(lower);
      if (exact) return exact;

      const fallbacks: Record<string, string[]> = {
        'user story': ['product backlog item', 'issue', 'task'],
        'product backlog item': ['user story', 'issue', 'task'],
        feature: ['epic', 'issue', 'task'],
        epic: ['feature', 'issue', 'task'],
        bug: ['issue', 'task'],
        task: ['issue', 'user story', 'product backlog item'],
      };
      for (const alt of fallbacks[lower] ?? ['task', 'issue']) {
        const hit = typeCatalog.get(alt);
        if (hit) return hit;
      }
      const first = typeCatalog.values().next().value;
      return (
        first ?? {
          name: requested,
          fields: new Set<string>(),
        }
      );
    };

    // Order tickets topologically so parent items are created before their children
    const remaining = [...dto.tickets];
    const ordered: typeof dto.tickets = [];
    const scheduledRefs = new Set<string>();
    const allRefs = new Set(dto.tickets.map((t) => t.ref));

    while (remaining.length > 0) {
      let progressed = false;
      for (let idx = 0; idx < remaining.length; ) {
        const item = remaining[idx];
        const parentRef = item.parentRef?.trim() || '';
        if (!parentRef || !allRefs.has(parentRef) || scheduledRefs.has(parentRef)) {
          ordered.push(item);
          scheduledRefs.add(item.ref);
          remaining.splice(idx, 1);
          progressed = true;
        } else {
          idx += 1;
        }
      }
      if (!progressed) {
        const next = remaining.shift()!;
        ordered.push(next);
        scheduledRefs.add(next.ref);
      }
    }

    const escapeHtml = (input: string) =>
      input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\r?\n/g, '<br/>');

    const patchHeaders = {
      ...this.buildHeaders(authHeaderUsed ?? ''),
      'Content-Type': 'application/json-patch+json',
    };

    const refToCreated = new Map<string, { id: number; apiUrl: string }>();
    const createdItems: {
      ref: string;
      parentRef: string;
      externalId: number;
      parentExternalId: number | null;
      workItemType: string;
      layer: string;
      title: string;
      state: string;
      url: string;
    }[] = [];
    const errors: { ref: string; title: string; error: string }[] = [];

    for (const ticket of ordered) {
      const resolved = resolveWorkItemType(ticket.workItemType);
      const hasFieldInfo = resolved.fields.size > 0;
      const supports = (refName: string) => !hasFieldInfo || resolved.fields.has(refName);

      const descParts: string[] = [];
      if (ticket.description?.trim()) {
        descParts.push(`<p>${escapeHtml(ticket.description.trim())}</p>`);
      }
      if (ticket.relevantFiles && ticket.relevantFiles.length > 0) {
        descParts.push(
          `<p><strong>Referenced Files:</strong><br/><code>${ticket.relevantFiles
            .map((f) => escapeHtml(f))
            .join('<br/>')}</code></p>`,
        );
      }

      const patchOps: { op: 'add'; path: string; value: unknown }[] = [
        {
          op: 'add',
          path: '/fields/System.Title',
          value: ticket.title.slice(0, 255),
        },
      ];

      if (descParts.length > 0 && supports('System.Description')) {
        patchOps.push({
          op: 'add',
          path: '/fields/System.Description',
          value: descParts.join(''),
        });
      }

      if (
        ticket.acceptanceCriteria?.trim() &&
        supports('Microsoft.VSTS.Common.AcceptanceCriteria')
      ) {
        patchOps.push({
          op: 'add',
          path: '/fields/Microsoft.VSTS.Common.AcceptanceCriteria',
          value: `<div>${escapeHtml(ticket.acceptanceCriteria.trim())}</div>`,
        });
      }

      if (
        typeof ticket.priority === 'number' &&
        supports('Microsoft.VSTS.Common.Priority')
      ) {
        patchOps.push({
          op: 'add',
          path: '/fields/Microsoft.VSTS.Common.Priority',
          value: Math.min(4, Math.max(1, ticket.priority)),
        });
      }

      if (typeof ticket.effort === 'number' && ticket.effort >= 0) {
        if (supports('Microsoft.VSTS.Scheduling.Effort')) {
          patchOps.push({
            op: 'add',
            path: '/fields/Microsoft.VSTS.Scheduling.Effort',
            value: ticket.effort,
          });
        } else if (supports('Microsoft.VSTS.Scheduling.StoryPoints')) {
          patchOps.push({
            op: 'add',
            path: '/fields/Microsoft.VSTS.Scheduling.StoryPoints',
            value: ticket.effort,
          });
        } else if (supports('Microsoft.VSTS.Scheduling.OriginalEstimate')) {
          patchOps.push({
            op: 'add',
            path: '/fields/Microsoft.VSTS.Scheduling.OriginalEstimate',
            value: ticket.effort,
          });
        }
      }

      const tagParts = [
        ...(ticket.tags
          ? ticket.tags
              .split(/[;,]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : []),
        ...(ticket.layer && ticket.layer !== 'General' ? [ticket.layer] : []),
      ];
      if (tagParts.length > 0 && supports('System.Tags')) {
        patchOps.push({
          op: 'add',
          path: '/fields/System.Tags',
          value: Array.from(new Set(tagParts)).join('; '),
        });
      }

      const parentCreated = ticket.parentRef ? refToCreated.get(ticket.parentRef) : undefined;
      if (parentCreated) {
        patchOps.push({
          op: 'add',
          path: '/relations/-',
          value: {
            rel: 'System.LinkTypes.Hierarchy-Reverse',
            url: parentCreated.apiUrl,
            attributes: { comment: 'Linked from EngOps Hub AI Ticket Generator' },
          },
        });
      }

      try {
        const createUrl = `${baseProjUrl}/_apis/wit/workitems/${encodeURIComponent(
          `$${resolved.name}`,
        )}?api-version=7.1`;
        const res = await fetch(createUrl, {
          method: 'POST',
          headers: patchHeaders,
          body: JSON.stringify(patchOps),
        });

        const raw = await res.text();
        if (!res.ok || raw.trimStart().startsWith('<')) {
          let errMsg = `HTTP ${res.status}`;
          try {
            const parsedErr = JSON.parse(raw) as { message?: string };
            if (parsedErr.message) errMsg = parsedErr.message;
          } catch {
            // keep status fallback
          }
          errors.push({ ref: ticket.ref, title: ticket.title, error: errMsg });
          continue;
        }

        const created = JSON.parse(raw) as {
          id: number;
          url?: string;
          fields?: Record<string, unknown>;
          _links?: { html?: { href?: string } };
        };

        const fields = created.fields ?? {};
        const actualType = fieldString(fields['System.WorkItemType'], resolved.name);
        const actualState = fieldString(fields['System.State'], 'New');
        const actualTitle = fieldString(fields['System.Title'], ticket.title);
        const htmlUrl =
          created._links?.html?.href ??
          `${baseProjUrl}/_workitems/edit/${created.id}`;
        const apiUrl =
          created.url ??
          `https://dev.azure.com/${encodeURIComponent(conn.organization)}/_apis/wit/workItems/${created.id}`;

        refToCreated.set(ticket.ref, { id: created.id, apiUrl });

        await this.prisma.azureWorkItem.upsert({
          where: {
            projectId_externalId: {
              projectId: conn.projectId,
              externalId: created.id,
            },
          },
          update: {
            title: actualTitle,
            workItemType: actualType,
            state: actualState,
            priority: typeof ticket.priority === 'number' ? ticket.priority : null,
            url: htmlUrl,
          },
          create: {
            projectId: conn.projectId,
            externalId: created.id,
            title: actualTitle,
            workItemType: actualType,
            state: actualState,
            priority: typeof ticket.priority === 'number' ? ticket.priority : null,
            url: htmlUrl,
          },
        });

        createdItems.push({
          ref: ticket.ref,
          parentRef: ticket.parentRef ?? '',
          externalId: created.id,
          parentExternalId: parentCreated?.id ?? null,
          workItemType: actualType,
          layer: ticket.layer ?? 'General',
          title: actualTitle,
          state: actualState,
          url: htmlUrl,
        });
      } catch (err) {
        errors.push({
          ref: ticket.ref,
          title: ticket.title,
          error: err instanceof Error ? err.message : 'Failed to create work item',
        });
      }
    }

    if (createdItems.length > 0) {
      const totalCount = await this.prisma.azureWorkItem.count({
        where: { projectId: conn.projectId },
      });
      await this.prisma.azureDevOpsConnection.update({
        where: { id: conn.id },
        data: { lastSyncedAt: new Date(), workItemCount: totalCount },
      });
    }

    if (createdItems.length === 0 && errors.length > 0) {
      throw new BadRequestException(
        `Azure DevOps rejected work item creation: ${errors[0].error}`,
      );
    }

    return {
      organization: conn.organization,
      azureProject: conn.azureProject,
      projectId: conn.projectId,
      createdCount: createdItems.length,
      failedCount: errors.length,
      createdItems,
      errors,
    };
  }
}
