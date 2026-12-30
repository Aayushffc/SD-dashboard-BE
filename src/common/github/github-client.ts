export const GITHUB_API_BASE = 'https://api.github.com';

export const GITHUB_DEFAULT_HEADERS: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'Engineering-Operations-Hub',
};

export interface GitHubRequestOptions {
  method?: string;
  token?: string | null;
  raw?: boolean;
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

/**
 * Encodes each segment of a repository file path for GitHub REST Contents URLs.
 */
export function encodeGitHubPath(filePath: string): string {
  return filePath
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

/**
 * Builds standard GitHub REST API headers with optional Bearer auth and raw content mode.
 */
export function buildGitHubHeaders(
  token?: string | null,
  opts: { raw?: boolean; headers?: Record<string, string> } = {},
): Record<string, string> {
  return {
    ...GITHUB_DEFAULT_HEADERS,
    ...(opts.raw ? { Accept: 'application/vnd.github.raw+json' } : {}),
    ...opts.headers,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/**
 * Executes a single GitHub REST API request with standard headers and timeout protection.
 */
export function requestGitHub(
  url: string,
  opts: GitHubRequestOptions = {},
): Promise<Response> {
  return fetch(url, {
    method: opts.method ?? 'GET',
    headers: buildGitHubHeaders(opts.token, {
      raw: opts.raw,
      headers: opts.headers,
    }),
    body: opts.body,
    ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
  });
}

/**
 * Executes a GitHub request trying candidate tokens in order and falling back on auth/visibility status codes.
 */
export async function fetchGitHubWithTokenList(
  url: string,
  tokens: string[],
  opts: Omit<GitHubRequestOptions, 'token'> = {},
): Promise<{ response: Response; tokenUsed: string | null }> {
  if (tokens.length === 0) {
    const response = await requestGitHub(url, opts);
    return { response, tokenUsed: null };
  }

  let lastResponse: Response | null = null;
  let lastToken: string | null = null;

  for (const token of tokens) {
    const response = await requestGitHub(url, { ...opts, token });
    lastResponse = response;
    lastToken = token;

    if (response.ok) {
      return { response, tokenUsed: token };
    }

    if (response.status !== 401 && response.status !== 403 && response.status !== 404) {
      return { response, tokenUsed: token };
    }
  }

  return {
    response: lastResponse as Response,
    tokenUsed: lastToken,
  };
}

function repoBase(owner: string, repo: string): string {
  return `${GITHUB_API_BASE}/repos/${owner}/${repo}`;
}

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      qs.set(key, String(value));
    }
  }
  const encoded = qs.toString();
  return encoded ? `?${encoded}` : '';
}

/**
 * Centralized GitHub REST API v3 URL builders.
 */
export const githubEndpoints = {
  user: () => `${GITHUB_API_BASE}/user`,
  userOrgs: (perPage = 50) => `${GITHUB_API_BASE}/user/orgs?per_page=${perPage}`,
  userRepos: (page = 1, perPage = 100) =>
    `${GITHUB_API_BASE}/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&per_page=${perPage}&page=${page}`,

  repo: (owner: string, repo: string) => repoBase(owner, repo),
  readme: (owner: string, repo: string) => `${repoBase(owner, repo)}/readme`,

  tree: (owner: string, repo: string, ref: string, recursive = true) =>
    `${repoBase(owner, repo)}/git/trees/${encodeURIComponent(ref)}${recursive ? '?recursive=1' : ''}`,

  contents: (owner: string, repo: string, filePath: string, ref?: string | null) =>
    `${repoBase(owner, repo)}/contents/${encodeGitHubPath(filePath)}${
      ref ? `?ref=${encodeURIComponent(ref)}` : ''
    }`,

  gitRef: (owner: string, repo: string, branch: string) =>
    `${repoBase(owner, repo)}/git/ref/heads/${encodeURIComponent(branch)}`,

  gitRefs: (owner: string, repo: string) => `${repoBase(owner, repo)}/git/refs`,

  branches: (owner: string, repo: string, perPage = 50) =>
    `${repoBase(owner, repo)}/branches?per_page=${perPage}`,

  branch: (owner: string, repo: string, branch: string) =>
    `${repoBase(owner, repo)}/branches/${encodeURIComponent(branch)}`,

  tags: (owner: string, repo: string, perPage = 30) =>
    `${repoBase(owner, repo)}/tags?per_page=${perPage}`,

  commits: (
    owner: string,
    repo: string,
    params: { sha?: string | null; perPage?: number; page?: number } = {},
  ) =>
    `${repoBase(owner, repo)}/commits${buildQuery({
      sha: params.sha,
      per_page: params.perPage,
      page: params.page,
    })}`,

  commitPulls: (owner: string, repo: string, sha: string) =>
    `${repoBase(owner, repo)}/commits/${encodeURIComponent(sha)}/pulls`,

  compare: (owner: string, repo: string, base: string, head: string) =>
    `${repoBase(owner, repo)}/compare/${encodeURIComponent(base)}...${encodeURIComponent(head)}`,

  pulls: (
    owner: string,
    repo: string,
    params: {
      state?: 'all' | 'open' | 'closed';
      base?: string;
      sort?: string;
      direction?: string;
      perPage?: number;
      page?: number;
    } = {},
  ) =>
    `${repoBase(owner, repo)}/pulls${buildQuery({
      state: params.state,
      base: params.base,
      sort: params.sort,
      direction: params.direction,
      per_page: params.perPage,
      page: params.page,
    })}`,

  pull: (owner: string, repo: string, prNumber: number) =>
    `${repoBase(owner, repo)}/pulls/${prNumber}`,

  pullFiles: (owner: string, repo: string, prNumber: number, perPage = 60) =>
    `${repoBase(owner, repo)}/pulls/${prNumber}/files?per_page=${perPage}`,

  pullCommits: (owner: string, repo: string, prNumber: number, perPage = 50) =>
    `${repoBase(owner, repo)}/pulls/${prNumber}/commits?per_page=${perPage}`,

  issues: (
    owner: string,
    repo: string,
    params: { state?: 'all' | 'open' | 'closed'; perPage?: number } = {},
  ) =>
    `${repoBase(owner, repo)}/issues${buildQuery({
      state: params.state,
      per_page: params.perPage,
    })}`,

  workflows: (owner: string, repo: string, perPage = 30) =>
    `${repoBase(owner, repo)}/actions/workflows?per_page=${perPage}`,

  workflowDispatch: (owner: string, repo: string, workflowId: string | number) =>
    `${repoBase(owner, repo)}/actions/workflows/${encodeURIComponent(String(workflowId))}/dispatches`,

  runs: (owner: string, repo: string, perPage = 15, page?: number) =>
    `${repoBase(owner, repo)}/actions/runs${buildQuery({
      per_page: perPage,
      page,
    })}`,

  runDetail: (owner: string, repo: string, runId: string | number) =>
    `${repoBase(owner, repo)}/actions/runs/${encodeURIComponent(String(runId))}`,

  runAction: (owner: string, repo: string, runId: string | number, action: string) =>
    `${repoBase(owner, repo)}/actions/runs/${encodeURIComponent(String(runId))}/${action}`,

  runJobs: (owner: string, repo: string, runId: string | number, perPage = 50) =>
    `${repoBase(owner, repo)}/actions/runs/${encodeURIComponent(String(runId))}/jobs?per_page=${perPage}`,

  runArtifacts: (owner: string, repo: string, runId: string | number, perPage = 20) =>
    `${repoBase(owner, repo)}/actions/runs/${encodeURIComponent(String(runId))}/artifacts?per_page=${perPage}`,

  artifactZip: (owner: string, repo: string, artifactId: string | number) =>
    `${repoBase(owner, repo)}/actions/artifacts/${encodeURIComponent(String(artifactId))}/zip`,

  jobLogs: (owner: string, repo: string, jobId: string | number) =>
    `${repoBase(owner, repo)}/actions/jobs/${encodeURIComponent(String(jobId))}/logs`,

  releases: (
    owner: string,
    repo: string,
    params: { perPage?: number; page?: number } = {},
  ) =>
    `${repoBase(owner, repo)}/releases${buildQuery({
      per_page: params.perPage,
      page: params.page,
    })}`,

  release: (owner: string, repo: string, releaseId: string | number) =>
    `${repoBase(owner, repo)}/releases/${encodeURIComponent(String(releaseId))}`,

  hooks: (owner: string, repo: string, perPage?: number) =>
    `${repoBase(owner, repo)}/hooks${buildQuery({ per_page: perPage })}`,

  hook: (owner: string, repo: string, hookId: string | number) =>
    `${repoBase(owner, repo)}/hooks/${encodeURIComponent(String(hookId))}`,
};
