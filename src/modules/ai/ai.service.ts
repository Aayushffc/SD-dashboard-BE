import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import mammoth from 'mammoth';
import { extractText as extractPdfText } from 'unpdf';
import { PrismaService } from '../../database/prisma.service.js';
import { RepoIntelligenceService } from '../github/repo-intelligence.service.js';
import type {
  AnalyzeProjectBriefDto,
  GenerateMomDto,
  GenerateTicketsDto,
  LinkAiContextDto,
} from './dto/ai.dto.js';

const GITHUB_HEADERS: Record<string, string> = {
  Accept: 'application/vnd.github+json',
  'User-Agent': 'Engineering-Operations-Hub',
};

export type TicketLayer = 'FE' | 'BE' | 'QA' | 'General';

export interface GeneratedTicketItem {
  ref: string;
  parentRef: string;
  workItemType: string;
  layer: TicketLayer;
  title: string;
  description: string;
  acceptanceCriteria: string;
  priority: number;
  effort: number | null;
  tags: string;
  areaPath: string;
  iterationPath: string;
  relevantFiles: string[];
}

function normalizeTicketLayer(
  rawLayer: unknown,
  workItemType: string,
  title: string,
  tags: string,
  relevantFiles: string[],
): TicketLayer {
  const upper = typeof rawLayer === 'string' ? rawLayer.trim().toUpperCase() : '';
  if (upper === 'FE' || upper === 'FRONTEND') return 'FE';
  if (upper === 'BE' || upper === 'BACKEND') return 'BE';
  if (upper === 'QA' || upper === 'TESTING') return 'QA';
  if (upper === 'GENERAL') return 'General';

  const typeLower = workItemType.toLowerCase();
  if (typeLower.includes('feature') || typeLower.includes('story') || typeLower.includes('epic')) {
    return 'General';
  }

  const hay = `${title} ${tags} ${relevantFiles.join(' ')}`.toLowerCase();
  if (/\b(qa|e2e|regression|playwright|vitest|test case)\b|\[qa\]/.test(hay)) return 'QA';
  if (
    /\b(be|backend|api|prisma|schema|controller|service|dto|migration|webhook|endpoint|sql|nest)\b|\[be\]|sd-dashboard-be/.test(
      hay,
    )
  ) {
    return 'BE';
  }
  if (
    /\b(fe|frontend|ui|ux|component|page|modal|dialog|form|css|tailwind|react|next)\b|\[fe\]|src\/components|src\/app/.test(
      hay,
    )
  ) {
    return 'FE';
  }
  return 'General';
}

function escapeCsvCell(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n');
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function buildAzureCsv(tickets: GeneratedTicketItem[]): string {
  const headers = [
    'ID',
    'Work Item Type',
    'Layer',
    'Title',
    'Description',
    'Acceptance Criteria',
    'Priority',
    'Effort',
    'State',
    'Area Path',
    'Iteration Path',
    'Tags',
    'Parent Ref',
    'Relevant Files',
  ];

  const rows = tickets.map((t) => [
    t.ref,
    t.workItemType,
    t.layer,
    t.title,
    t.description,
    t.acceptanceCriteria,
    String(t.priority),
    t.effort !== null ? String(t.effort) : '',
    'New',
    t.areaPath,
    t.iterationPath,
    t.tags,
    t.parentRef,
    t.relevantFiles.join('; '),
  ]);

  return [headers, ...rows]
    .map((row) => row.map((cell) => escapeCsvCell(cell)).join(','))
    .join('\r\n');
}

function pickKeyCodePaths(paths: string[]): string[] {
  const ignored =
    /(node_modules\/|\.git\/|dist\/|build\/|\.next\/|coverage\/|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|\.(png|jpg|jpeg|gif|svg|ico|woff2?|pdf|zip|map)$)/i;

  const clean = paths.filter((p) => !ignored.test(p));

  const priorityPatterns = [
    /^package\.json$/i,
    /^tsconfig\.json$/i,
    /prisma\/schema\.prisma$/i,
    /^src\/app\.module\.ts$/i,
    /^src\/main\.ts$/i,
    /^src\/index\.(ts|js)$/i,
    /^app\.(ts|js)$/i,
    /^server\.(ts|js)$/i,
    /routes?\//i,
    /controllers?\//i,
    /services?\//i,
    /models?\//i,
    /schema/i,
  ];

  const selected: string[] = [];
  for (const pat of priorityPatterns) {
    for (const p of clean) {
      if (pat.test(p) && !selected.includes(p)) {
        selected.push(p);
        if (selected.length >= 7) return selected;
      }
    }
  }
  return selected;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

const TEXT_EXTENSIONS = new Set([
  'txt',
  'md',
  'markdown',
  'vtt',
  'srt',
  'csv',
  'tsv',
  'json',
  'yaml',
  'yml',
  'xml',
  'html',
  'htm',
  'log',
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'py',
  'sql',
  'prisma',
  'sh',
  'bash',
  'env',
  'toml',
  'ini',
  'conf',
]);

function cleanSubtitleTranscript(raw: string): string {
  return raw
    .replace(/^WEBVTT.*$/gim, '')
    .replace(/^\d+\s*$/gm, '')
    .replace(/^\d{2}:\d{2}(?::\d{2})?[.,]\d{3}\s*-->\s*\d{2}:\d{2}(?::\d{2})?[.,]\d{3}.*$/gm, '')
    .replace(/<\/?v\s*([^>]*)>/gi, (_, speaker: string) =>
      speaker.trim() ? `${speaker.trim()}: ` : '',
    )
    .replace(/<\/?[^>]+>/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface ExtractedAiFile {
  name: string;
  mimeType: string;
  size: number;
  charCount: number;
  extractedText: string;
  truncated: boolean;
}

@Injectable()
export class AiService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    @Optional() private readonly repoIntelligence?: RepoIntelligenceService,
  ) {}

  async getWorkspace() {
    const groqKey = this.configService.get<string>('integrations.groqApiKey')?.trim();
    const groqModel =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';

    const [projects, repositories, azureConnections, docsCount, workItemsCount] =
      await Promise.all([
        this.prisma.project.findMany({
          orderBy: { name: 'asc' },
          include: {
            repositories: {
              select: { id: true, fullName: true, defaultBranch: true, isPrivate: true },
            },
            azureConnection: {
              select: {
                id: true,
                organization: true,
                azureProject: true,
                workItemCount: true,
              },
            },
            _count: {
              select: { repositories: true, azureWorkItems: true, documents: true },
            },
          },
        }),
        this.prisma.repositoryConnection.findMany({
          orderBy: { fullName: 'asc' },
          select: {
            id: true,
            fullName: true,
            defaultBranch: true,
            isPrivate: true,
            projectId: true,
            description: true,
          },
        }),
        this.prisma.azureDevOpsConnection.findMany({
          orderBy: { azureProject: 'asc' },
          select: {
            id: true,
            organization: true,
            azureProject: true,
            projectId: true,
            workItemCount: true,
          },
        }),
        this.prisma.document.count(),
        this.prisma.azureWorkItem.count(),
      ]);

    return {
      aiConfigured: Boolean(groqKey),
      provider: 'Groq',
      model: groqModel,
      projects,
      repositories,
      azureConnections,
      stats: {
        projectsCount: projects.length,
        reposCount: repositories.length,
        docsCount,
        workItemsCount,
      },
    };
  }

  async linkProjectContext(dto: LinkAiContextDto) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      select: { id: true, code: true, name: true },
    });
    if (!project) {
      throw new NotFoundException('Target Hub Project not found');
    }

    const repoIds = Array.from(
      new Set([
        ...(dto.repositoryIds ?? []),
        ...(dto.repositoryId ? [dto.repositoryId] : []),
      ]),
    );

    await this.prisma.$transaction(async (tx) => {
      if (repoIds.length > 0) {
        await tx.repositoryConnection.updateMany({
          where: { id: { in: repoIds } },
          data: { projectId: project.id },
        });
      }

      if (dto.azureConnectionId) {
        const az = await tx.azureDevOpsConnection.findUnique({
          where: { id: dto.azureConnectionId },
          select: { id: true, projectId: true },
        });
        if (!az) {
          throw new NotFoundException('Azure DevOps connection not found');
        }
        if (az.projectId !== project.id) {
          await tx.azureDevOpsConnection.deleteMany({
            where: { projectId: project.id, id: { not: az.id } },
          });
          await tx.azureWorkItem.updateMany({
            where: { projectId: az.projectId },
            data: { projectId: project.id },
          });
          await tx.azureDevOpsConnection.update({
            where: { id: az.id },
            data: { projectId: project.id },
          });
        }
      }
    });

    return {
      linked: true,
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      linkedReposCount: repoIds.length,
    };
  }

  private async getGitHubTokens(userId: string): Promise<string[]> {
    const accounts = await this.prisma.account.findMany({
      where: {
        userId,
        provider: { in: ['github-oauth', 'github', 'github-pat'] },
        access_token: { not: null },
      },
      orderBy: { updatedAt: 'desc' },
      select: { provider: true, access_token: true },
    });

    const tokens: string[] = [];
    const seen = new Set<string>();
    const push = (t?: string | null) => {
      const trimmed = t?.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        tokens.push(trimmed);
      }
    };

    for (const p of ['github-oauth', 'github', 'github-pat']) {
      const match = accounts.find((a) => a.provider === p);
      push(match?.access_token);
    }
    push(this.configService.get<string>('integrations.githubToken'));
    return tokens;
  }

  private async fetchGitHubWithTokens(url: string, tokens: string[], raw = false) {
    const headers: Record<string, string> = {
      ...GITHUB_HEADERS,
      ...(raw ? { Accept: 'application/vnd.github.raw+json' } : {}),
    };

    if (tokens.length === 0) {
      return fetch(url, { headers });
    }

    let lastRes: Response | null = null;
    for (const token of tokens) {
      const res = await fetch(url, {
        headers: { ...headers, Authorization: `Bearer ${token}` },
      });
      lastRes = res;
      if (res.ok) return res;
      if (res.status !== 401 && res.status !== 403 && res.status !== 404) return res;
    }
    return lastRes as Response;
  }

  private async gatherCodeContext(
    userId: string,
    repositoryId: string,
  ): Promise<{
    repoName: string;
    treePaths: string[];
    codeSnippets: { path: string; content: string }[];
    readme: string | null;
    recentPrs: string[];
  }> {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: repositoryId },
      include: {
        pullRequests: {
          take: 10,
          orderBy: { updatedAt: 'desc' },
          select: { prNumber: true, title: true, state: true },
        },
      },
    });

    if (!repo) {
      throw new NotFoundException('Selected GitHub repository not found');
    }

    const tokens = await this.getGitHubTokens(userId);
    const treeRes = await this.fetchGitHubWithTokens(
      `https://api.github.com/repos/${repo.owner}/${repo.repo}/git/trees/${encodeURIComponent(repo.defaultBranch)}?recursive=1`,
      tokens,
    );

    let allPaths: string[] = [];
    if (treeRes.ok) {
      const treeJson = (await treeRes.json()) as {
        tree?: { path: string; type: string }[];
      };
      allPaths = (treeJson.tree ?? [])
        .filter((item) => item.type === 'blob')
        .map((item) => item.path);
    }

    const keyFiles = pickKeyCodePaths(allPaths);
    const codeSnippets = (
      await Promise.all(
        keyFiles.map(async (filePath) => {
          const encoded = filePath
            .split('/')
            .map((s) => encodeURIComponent(s))
            .join('/');
          const res = await this.fetchGitHubWithTokens(
            `https://api.github.com/repos/${repo.owner}/${repo.repo}/contents/${encoded}`,
            tokens,
            true,
          );
          if (!res.ok) return null;
          const text = await res.text();
          return {
            path: filePath,
            content: text.slice(0, 3500),
          };
        }),
      )
    ).filter((s): s is { path: string; content: string } => s !== null);

    const ignored = /(node_modules\/|\.git\/|dist\/|build\/|\.next\/|package-lock\.json)/i;
    const treePaths = allPaths.filter((p) => !ignored.test(p)).slice(0, 160);

    return {
      repoName: repo.fullName,
      treePaths,
      codeSnippets,
      readme: repo.readmeContent ? repo.readmeContent.slice(0, 4000) : null,
      recentPrs: repo.pullRequests.map((p) => `#${p.prNumber} [${p.state}] ${p.title}`),
    };
  }

  async extractUploadedFiles(files: Express.Multer.File[]): Promise<{ files: ExtractedAiFile[] }> {
    if (!files || files.length === 0) {
      throw new BadRequestException('Please select at least one file to upload.');
    }

    const MAX_CHARS_PER_FILE = 30000;
    const results: ExtractedAiFile[] = [];

    for (const file of files) {
      const name = file.originalname || 'untitled';
      const ext = name.split('.').pop()?.toLowerCase() ?? '';
      const mime = file.mimetype || 'application/octet-stream';

      let rawText = '';

      if (ext === 'pdf' || mime === 'application/pdf') {
        try {
          const parsed = await extractPdfText(new Uint8Array(file.buffer), {
            mergePages: true,
          });
          rawText = Array.isArray(parsed.text) ? parsed.text.join('\n') : (parsed.text ?? '');
        } catch {
          throw new BadRequestException(`Failed to extract text from PDF "${name}".`);
        }
      } else if (
        ext === 'docx' ||
        mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      ) {
        try {
          const parsed = await mammoth.extractRawText({ buffer: file.buffer });
          rawText = parsed.value ?? '';
        } catch {
          throw new BadRequestException(`Failed to extract text from Word file "${name}".`);
        }
      } else if (
        TEXT_EXTENSIONS.has(ext) ||
        mime.startsWith('text/') ||
        mime === 'application/json' ||
        mime === 'application/xml' ||
        mime === 'application/csv'
      ) {
        rawText = file.buffer.toString('utf8');
        if (ext === 'vtt' || ext === 'srt') {
          rawText = cleanSubtitleTranscript(rawText);
        }
      } else {
        throw new BadRequestException(
          `Unsupported file format for "${name}". Supported formats: PDF, DOCX, TXT, MD, VTT, SRT, CSV, JSON, YAML, and source/log files.`,
        );
      }

      const cleaned = rawText.replace(/\r\n/g, '\n').trim();
      if (!cleaned) {
        throw new BadRequestException(
          `No readable text could be extracted from "${name}".`,
        );
      }

      const truncated = cleaned.length > MAX_CHARS_PER_FILE;
      const extractedText = truncated ? cleaned.slice(0, MAX_CHARS_PER_FILE) : cleaned;

      results.push({
        name,
        mimeType: mime,
        size: file.size,
        charCount: extractedText.length,
        extractedText,
        truncated,
      });
    }

    return { files: results };
  }

  async generateTickets(userId: string, dto: GenerateTicketsDto) {
    const groqApiKey = this.configService.get<string>('integrations.groqApiKey')?.trim();
    const groqModel =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';

    if (!groqApiKey) {
      throw new BadRequestException(
        'GROQ_API_KEY is not configured on the backend.',
      );
    }

    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      include: {
        repositories: { orderBy: { lastSyncedAt: 'desc' } },
        azureConnection: true,
      },
    });
    if (!project) {
      throw new NotFoundException('Selected Project not found.');
    }

    const allowedRepoIds = new Set(project.repositories.map((r) => r.id));
    const requestedRepoIds = Array.from(
      new Set([
        ...(dto.repositoryIds ?? []),
        ...(dto.repositoryId ? [dto.repositoryId] : []),
      ]),
    ).filter((id) => allowedRepoIds.has(id));

    const targetRepoIds =
      requestedRepoIds.length > 0
        ? requestedRepoIds.slice(0, 5)
        : project.repositories.map((r) => r.id).slice(0, 5);

    const targetAzureConn =
      dto.azureConnectionId && project.azureConnection?.id === dto.azureConnectionId
        ? project.azureConnection
        : !dto.azureConnectionId
          ? project.azureConnection
          : null;

    const azureProjectId = targetAzureConn?.projectId ?? project.id;

    const docProjectIds = Array.from(
      new Set(
        [project?.id, targetAzureConn?.projectId].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );

    const [codeCtxList, docs, azureItems] = await Promise.all([
      dto.includeCodeContext && targetRepoIds.length > 0
        ? Promise.all(
            targetRepoIds.map((repoId) => this.gatherCodeContext(userId, repoId)),
          )
        : Promise.resolve([]),
      dto.includeDocsContext && docProjectIds.length > 0
        ? this.prisma.document.findMany({
            where: { projectId: { in: docProjectIds } },
            take: 10,
            orderBy: { updatedAt: 'desc' },
            select: { title: true, category: true, content: true },
          })
        : Promise.resolve([]),
      dto.includeAzureContext && azureProjectId
        ? this.prisma.azureWorkItem.findMany({
            where: { projectId: azureProjectId },
            take: 45,
            orderBy: { updatedAt: 'desc' },
            select: {
              externalId: true,
              title: true,
              workItemType: true,
              state: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const contextSections: string[] = [];

    if (project) {
      contextSections.push(
        `### HUB PROJECT\nCode: ${project.code}\nName: ${project.name}\nTech Stack: ${project.techStack ?? 'N/A'}\nDescription: ${project.description ?? 'N/A'}`,
      );
    }

    if (targetAzureConn) {
      contextSections.push(
        `### AZURE DEVOPS TARGET\nOrganization: ${targetAzureConn.organization}\nAzure Project: ${targetAzureConn.azureProject}`,
      );
    }

    for (const codeCtx of codeCtxList) {
      const treeCap = codeCtxList.length > 1 ? 85 : 160;
      const snippetCap = codeCtxList.length > 1 ? 2000 : 3500;
      contextSections.push(
        `### GITHUB REPOSITORY: ${codeCtx.repoName}\n#### File Tree (${Math.min(codeCtx.treePaths.length, treeCap)} files shown):\n${codeCtx.treePaths.slice(0, treeCap).join('\n')}\n\n#### Key Source & Config Files:\n${codeCtx.codeSnippets
          .map((s) => `--- ${codeCtx.repoName}/${s.path} ---\n${s.content.slice(0, snippetCap)}`)
          .join('\n\n')}${
          codeCtx.readme ? `\n\n#### README.md:\n${codeCtx.readme.slice(0, 2500)}` : ''
        }${
          codeCtx.recentPrs.length > 0
            ? `\n\n#### Recent Pull Requests:\n${codeCtx.recentPrs.join('\n')}`
            : ''
        }`,
      );
    }

    if (docs.length > 0) {
      contextSections.push(
        `### PROJECT DOCUMENTATION (${docs.length} docs):\n${docs
          .map(
            (d) =>
              `--- ${d.title} (${d.category}) ---\n${d.content.slice(0, 2200)}`,
          )
          .join('\n\n')}`,
      );
    }

    if (azureItems.length > 0) {
      contextSections.push(
        `### EXISTING AZURE BOARDS WORK ITEMS (${azureItems.length} shown — avoid duplicates):\n${azureItems
          .map((w) => `#${w.externalId} [${w.workItemType} | ${w.state}] ${w.title}`)
          .join('\n')}`,
      );
    }

    if (this.repoIntelligence && project?.id && dto.includeCodeContext !== false) {
      try {
        const semanticQuery = dto.requirement.trim() || 'architecture API models tests';
        const semanticHits = await this.repoIntelligence.searchProjectContext({
          projectId: project.id,
          query: semanticQuery,
          repositoryIds: targetRepoIds,
          limit: 6,
        });
        if (semanticHits.length > 0) {
          contextSections.push(
            `### SEMANTIC CODE & DOC GRAPH MATCHES (pgvector + AST):\n${semanticHits
              .map(
                (h) =>
                  `- [${h.chunkType}] ${h.repositoryName}/${h.filePath}:L${h.startLine}-${h.endLine}${
                    h.symbolName ? ` (${h.symbolName})` : ''
                  }\n  Related docs: ${h.relatedDocs.join(', ') || 'none'} | Covering tests: ${
                    h.relatedTests.join(', ') || 'none'
                  }\n  ${h.content.slice(0, 600)}`,
              )
              .join('\n\n')}`,
          );
        }
      } catch {
        // Non-fatal fallback to standard repo context
      }
    }

    const attachedFiles = dto.attachedFiles ?? [];
    if (attachedFiles.length > 0) {
      const perFileBudget = Math.max(
        2500,
        Math.floor(14000 / Math.max(1, attachedFiles.length)),
      );
      contextSections.push(
        `### UPLOADED REFERENCE FILES (${attachedFiles.length} file(s)):\n${attachedFiles
          .map(
            (f) =>
              `--- File: ${f.name} (${f.mimeType}) ---\n${f.content.slice(0, perFileBudget)}`,
          )
          .join('\n\n')}`,
      );
    }

    const granularityNote =
      dto.ticketGranularity === 'detailed'
        ? 'Produce a comprehensive 3-tier breakdown: 1 Feature -> 2-3 User Stories -> separate granular BE Tasks, FE Tasks, and QA Tasks (~10-16 work items total).'
        : dto.ticketGranularity === 'high_level'
        ? 'Produce a concise 3-tier breakdown: 1 Feature -> 1-2 User Stories -> focused BE Task(s) and FE Task(s) (~4-7 work items total).'
        : 'Produce a balanced 3-tier breakdown: 1 Feature -> 1-2 User Stories -> distinct BE Tasks, FE Tasks, and QA Task(s) (~6-11 work items total).';

    const defaultAreaPath = targetAzureConn?.azureProject || project?.name || 'Engineering';

    const systemPrompt = [
      'You are a Principal Software Architect and Technical Delivery Manager.',
      'Analyze the provided repository code structure, documentation, uploaded files, and existing Azure Boards work items.',
      'Generate concrete, codebase-grounded engineering tickets ready for Azure DevOps CSV import.',
      '',
      'STRICT HIERARCHY RULES (User Story -> Feature -> Tasks):',
      '1. Always output a clean 3-level hierarchy using `ref` and `parentRef`:',
      '   - Level 1: `Feature` (`workItemType: "Feature"`, `parentRef: ""`, `layer: "General"`). If the input is a User Story or feature request, define the overarching Feature first.',
      '   - Level 2: `User Story` (`workItemType: "User Story"`, `parentRef` set to the parent Feature `ref`, `layer: "General"`), written in user-outcome terms with clear Acceptance Criteria.',
      '   - Level 3: `Task` (`workItemType: "Task"`, `parentRef` set to its parent User Story `ref`).',
      '2. STRICT FE & BE TASK SEPARATION:',
      '   - NEVER combine Frontend and Backend implementation inside a single Task.',
      '   - Create dedicated Backend (`layer: "BE"`) Tasks for schema/Prisma changes, DTO validation, controllers, services, APIs, webhooks, and auth guards. Prefix title with "[BE] " and include "BE; backend" in `tags`.',
      '   - Create dedicated Frontend (`layer: "FE"`) Tasks for Next.js pages, React components, forms, client state, actions/API wiring, and UI states. Prefix title with "[FE] " and include "FE; frontend" in `tags`.',
      '   - When verification/testing is warranted, create separate QA (`layer: "QA"`) Tasks prefixed with "[QA] " and `tags` including "QA; testing".',
      '3. Order `tickets` cleanly: each Feature followed by its User Stories, and each User Story followed by its BE Tasks, then FE Tasks, then QA Tasks.',
      granularityNote,
      'Always reference real file paths, modules, schemas, or services from the provided context whenever available.',
      'Warn if the requirement overlaps with existing Azure Boards tickets.',
      'Return ONLY valid JSON matching this exact shape:',
      JSON.stringify({
        summary: 'Concise technical assessment of how this fits into the codebase',
        affectedModules: ['module or folder name'],
        risksAndDependencies: ['key risk or dependency'],
        duplicateWarnings: ['any overlap with existing Azure work items, or empty array'],
        tickets: [
          {
            ref: 'T-1',
            parentRef: '',
            workItemType: 'Feature',
            layer: 'General',
            title: 'Feature title',
            description: 'High-level capability scope across FE and BE',
            acceptanceCriteria: '- End-to-end capability acceptance criteria',
            priority: 2,
            effort: 8,
            tags: 'feature',
            areaPath: defaultAreaPath,
            iterationPath: defaultAreaPath,
            relevantFiles: [],
          },
          {
            ref: 'T-2',
            parentRef: 'T-1',
            workItemType: 'User Story',
            layer: 'General',
            title: 'As a user, I want ... so that ...',
            description: 'User story scope and functional flow',
            acceptanceCriteria: '- Given ... When ... Then ...',
            priority: 2,
            effort: 5,
            tags: 'user-story',
            areaPath: defaultAreaPath,
            iterationPath: defaultAreaPath,
            relevantFiles: [],
          },
          {
            ref: 'T-3',
            parentRef: 'T-2',
            workItemType: 'Task',
            layer: 'BE',
            title: '[BE] Implement API endpoint and persistence',
            description: 'Backend implementation details referencing actual modules/schemas',
            acceptanceCriteria: '- API validates payload and persists to DB',
            priority: 2,
            effort: 2,
            tags: 'BE; backend; api',
            areaPath: defaultAreaPath,
            iterationPath: defaultAreaPath,
            relevantFiles: ['src/modules/example/example.service.ts'],
          },
          {
            ref: 'T-4',
            parentRef: 'T-2',
            workItemType: 'Task',
            layer: 'FE',
            title: '[FE] Build UI workspace and form integration',
            description: 'Frontend implementation details referencing actual components/actions',
            acceptanceCriteria: '- UI renders loading, error, and success states cleanly',
            priority: 2,
            effort: 2,
            tags: 'FE; frontend; ui',
            areaPath: defaultAreaPath,
            iterationPath: defaultAreaPath,
            relevantFiles: ['src/components/example/example.tsx'],
          },
        ],
      }),
    ].join('\n');

    const requirementText =
      dto.requirement.trim() ||
      'Analyze the uploaded reference files and break down all requirements into concrete engineering tickets.';

    const userPrompt = [
      `## Requirement / Prompt\n${requirementText}`,
      contextSections.length > 0
        ? `## Project Context\n${contextSections.join('\n\n')}`
        : '## Project Context\nNo repository or documentation attached; infer clean engineering tasks from the requirement.',
    ].join('\n\n');

    const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: groqModel,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!groqRes.ok) {
      const errText = await groqRes.text().catch(() => '');
      throw new BadRequestException(
        `Groq API error (${groqRes.status}): ${errText.slice(0, 300) || 'Failed to generate tickets'}`,
      );
    }

    const groqJson = (await groqRes.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const rawContent = groqJson.choices?.[0]?.message?.content;
    if (!rawContent) {
      throw new BadRequestException('Groq returned an empty response.');
    }

    let parsed: {
      summary?: string;
      affectedModules?: string[];
      risksAndDependencies?: string[];
      duplicateWarnings?: string[];
      tickets?: Partial<GeneratedTicketItem>[];
    };
    try {
      parsed = JSON.parse(stripJsonFences(rawContent)) as typeof parsed;
    } catch {
      throw new BadRequestException(
        'Model output could not be parsed as JSON. Please retry.',
      );
    }

    const tickets: GeneratedTicketItem[] = (parsed.tickets ?? []).map((t, idx) => {
      const workItemType = t.workItemType?.trim() || 'Task';
      const rawTitle = t.title?.trim() || `Generated Task ${idx + 1}`;
      const rawTags = t.tags?.trim() || '';
      const relevantFiles = Array.isArray(t.relevantFiles)
        ? t.relevantFiles.filter((f): f is string => typeof f === 'string')
        : [];
      const layer = normalizeTicketLayer(
        (t as { layer?: unknown }).layer,
        workItemType,
        rawTitle,
        rawTags,
        relevantFiles,
      );

      let title = rawTitle;
      if (
        workItemType.toLowerCase() === 'task' &&
        (layer === 'BE' || layer === 'FE' || layer === 'QA') &&
        !/^\[(BE|FE|QA)\]/i.test(title)
      ) {
        title = `[${layer}] ${title}`;
      }

      return {
        ref: t.ref?.trim() || `T-${idx + 1}`,
        parentRef: t.parentRef?.trim() || '',
        workItemType,
        layer,
        title,
        description: t.description?.trim() || '',
        acceptanceCriteria: t.acceptanceCriteria?.trim() || '',
        priority:
          typeof t.priority === 'number' && t.priority >= 1 && t.priority <= 4
            ? Math.round(t.priority)
            : 2,
        effort: typeof t.effort === 'number' && t.effort > 0 ? t.effort : null,
        tags: rawTags,
        areaPath: t.areaPath?.trim() || defaultAreaPath,
        iterationPath: t.iterationPath?.trim() || defaultAreaPath,
        relevantFiles,
      };
    });

    const csvContent = buildAzureCsv(tickets);
    const repoNames = codeCtxList.map((c) => c.repoName);
    const totalTreeCount = codeCtxList.reduce((sum, c) => sum + c.treePaths.length, 0);
    const totalSnippetsCount = codeCtxList.reduce(
      (sum, c) => sum + c.codeSnippets.length,
      0,
    );
    const slugBase = (
      project?.code ||
      repoNames[0] ||
      targetAzureConn?.azureProject ||
      'tickets'
    )
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');

    return {
      model: groqModel,
      analysis: {
        summary: parsed.summary ?? '',
        affectedModules: parsed.affectedModules ?? [],
        risksAndDependencies: parsed.risksAndDependencies ?? [],
        duplicateWarnings: parsed.duplicateWarnings ?? [],
      },
      tickets,
      csvContent,
      fileName: `${slugBase}-azure-tickets.csv`,
      contextSummary: {
        projectCode: project?.code ?? null,
        repoName: repoNames.join(', ') || null,
        repoNames,
        codeTreeCount: totalTreeCount,
        codeSnippetsCount: totalSnippetsCount,
        docsCount: docs.length,
        azureProject: targetAzureConn
          ? `${targetAzureConn.organization}/${targetAzureConn.azureProject}`
          : null,
        existingWorkItemsChecked: azureItems.length,
        attachedFilesCount: attachedFiles.length,
        attachedFileNames: attachedFiles.map((f) => f.name),
      },
    };
  }

  async generateMomFromTranscript(dto: GenerateMomDto) {
    const groqKey = this.configService.get<string>('integrations.groqApiKey')?.trim();
    const groqModel =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';

    if (!groqKey) {
      throw new BadRequestException(
        'GROQ_API_KEY is not configured on the backend server.',
      );
    }

    const project = dto.projectId
      ? await this.prisma.project.findUnique({
          where: { id: dto.projectId },
          include: {
            repositories: { select: { fullName: true, description: true } },
            documents: {
              take: 5,
              orderBy: { updatedAt: 'desc' },
              select: { title: true, content: true },
            },
            azureWorkItems: {
              take: 15,
              orderBy: { updatedAt: 'desc' },
              select: { externalId: true, title: true, workItemType: true, state: true },
            },
          },
        })
      : null;

    const contextBlock = project
      ? [
          `Project: ${project.name} (${project.code})`,
          project.description ? `Description: ${project.description}` : '',
          project.techStack ? `Tech Stack: ${project.techStack}` : '',
          project.repositories.length
            ? `Repositories: ${project.repositories.map((r) => r.fullName).join(', ')}`
            : '',
          project.documents.length
            ? `Project Docs:\n${project.documents
                .map((d) => `- ${d.title}: ${d.content.slice(0, 600)}`)
                .join('\n')}`
            : '',
          project.azureWorkItems.length
            ? `Recent Work Items:\n${project.azureWorkItems
                .map((w) => `- #${w.externalId} [${w.workItemType}/${w.state}] ${w.title}`)
                .join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n')
      : 'No specific project selected (general engineering meeting).';

    const dateStr = dto.meetingDate || new Date().toISOString().slice(0, 10);

    const systemPrompt = [
      'You are an expert Engineering Operations assistant generating detailed, accurate Minutes of Meeting (MOM) from raw meeting transcripts.',
      'Use the provided project context (repositories, docs, work items) to accurately spell technical modules, APIs, and ticket references.',
      'Return ONLY valid JSON with these exact keys:',
      '{',
      '  "subject": string,',
      '  "meetingTitle": string,',
      '  "attendees": string[],',
      '  "executiveSummary": string,',
      '  "discussionPoints": string[],',
      '  "decisions": string[],',
      '  "actionItems": [{ "owner": string, "task": string, "dueDate": string }],',
      '  "risksAndBlockers": string[],',
      '  "markdownBody": string',
      '}',
      'Make "markdownBody" thorough, well-structured with headings, bullet lists, decisions, and a clean Action Items list ready for Email and Microsoft Teams.',
    ].join('\n');

    const attachedFiles = dto.attachedFiles ?? [];
    const perFileBudget =
      attachedFiles.length > 0
        ? Math.max(4000, Math.floor(20000 / attachedFiles.length))
        : 0;
    const attachedTranscriptBlock =
      attachedFiles.length > 0
        ? attachedFiles
            .map(
              (f) =>
                `--- Uploaded File: ${f.name} ---\n${f.content.slice(0, perFileBudget)}`,
            )
            .join('\n\n')
        : '';

    const combinedTranscript = [dto.transcript.trim(), attachedTranscriptBlock]
      .filter(Boolean)
      .join('\n\n');

    const userPrompt = [
      `Meeting Title Hint: ${dto.meetingTitle || 'Infer from transcript'}`,
      `Meeting Date: ${dateStr}`,
      '',
      '=== PROJECT CONTEXT ===',
      contextBlock,
      '',
      '=== MEETING TRANSCRIPT & ATTACHED FILES ===',
      combinedTranscript,
    ].join('\n');

    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: groqModel,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new BadRequestException(
        `Groq API error (${res.status}): ${errText.slice(0, 200)}`,
      );
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = json.choices?.[0]?.message?.content ?? '';
    let parsed: {
      subject?: string;
      meetingTitle?: string;
      attendees?: string[];
      executiveSummary?: string;
      discussionPoints?: string[];
      decisions?: string[];
      actionItems?: Array<{ owner?: string; task?: string; dueDate?: string }>;
      risksAndBlockers?: string[];
      markdownBody?: string;
    };
    try {
      parsed = JSON.parse(rawContent);
    } catch {
      throw new BadRequestException('AI returned invalid JSON for MOM generation.');
    }

    return {
      model: groqModel,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
      subject:
        parsed.subject?.trim() ||
        `${project ? `${project.name} – ` : ''}${parsed.meetingTitle || dto.meetingTitle || 'Engineering Sync'} – MOM (${dateStr})`,
      meetingTitle: parsed.meetingTitle?.trim() || dto.meetingTitle || 'Engineering Sync',
      attendees: parsed.attendees ?? [],
      executiveSummary: parsed.executiveSummary ?? '',
      discussionPoints: parsed.discussionPoints ?? [],
      decisions: parsed.decisions ?? [],
      actionItems: (parsed.actionItems ?? []).map((a) => ({
        owner: a.owner ?? 'Unassigned',
        task: a.task ?? '',
        dueDate: a.dueDate ?? 'TBD',
      })),
      risksAndBlockers: parsed.risksAndBlockers ?? [],
      markdownBody: parsed.markdownBody ?? parsed.executiveSummary ?? '',
    };
  }

  private async callGroqJson<T>(
    systemPrompt: string,
    userPrompt: string,
    errorLabel: string,
  ): Promise<{ model: string; data: T }> {
    const groqKey = this.configService.get<string>('integrations.groqApiKey')?.trim();
    const groqModel =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';

    if (!groqKey) {
      throw new BadRequestException(
        'GROQ_API_KEY is not configured on the backend server.',
      );
    }

    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: groqModel,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new BadRequestException(
        `Groq API error (${res.status}): ${errText.slice(0, 200) || `Failed ${errorLabel}`}`,
      );
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = json.choices?.[0]?.message?.content ?? '';
    if (!rawContent) {
      throw new BadRequestException(`Groq returned an empty response for ${errorLabel}.`);
    }

    try {
      return {
        model: groqModel,
        data: JSON.parse(stripJsonFences(rawContent)) as T,
      };
    } catch {
      throw new BadRequestException(`AI returned invalid JSON for ${errorLabel}.`);
    }
  }

  async analyzeProjectBrief(dto: AnalyzeProjectBriefDto) {
    const project = dto.projectId
      ? await this.prisma.project.findUnique({
          where: { id: dto.projectId },
          include: {
            repositories: { select: { fullName: true, description: true } },
            documents: {
              take: 5,
              orderBy: { updatedAt: 'desc' },
              select: { title: true, content: true },
            },
          },
        })
      : null;

    const projectContextBlock = project
      ? [
          `Existing Hub Project: ${project.name} (${project.code})`,
          project.description ? `Description: ${project.description}` : '',
          project.techStack ? `Existing Tech Stack: ${project.techStack}` : '',
          project.repositories.length
            ? `Repositories: ${project.repositories.map((r) => r.fullName).join(', ')}`
            : '',
          project.documents.length
            ? `Project Docs:\n${project.documents
                .map((d) => `- ${d.title}: ${d.content.slice(0, 500)}`)
                .join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : 'New / prospective project (no existing Hub project linked).';

    const attachedFiles = dto.attachedFiles ?? [];
    const perFileBudget =
      attachedFiles.length > 0
        ? Math.max(4000, Math.floor(20000 / attachedFiles.length))
        : 0;
    const attachedBlock =
      attachedFiles.length > 0
        ? attachedFiles
            .map(
              (f) =>
                `--- Attached Spec: ${f.name} ---\n${f.content.slice(0, perFileBudget)}`,
            )
            .join('\n\n')
        : '';

    const combinedBrief = [dto.brief.trim(), attachedBlock]
      .filter(Boolean)
      .join('\n\n');

    const systemPrompt = [
      'You are a Principal Solutions Architect analyzing a client message, Upwork job description, RFP, or project brief.',
      'Your job is to extract what the client already specified (including any technologies they requested or existing project stack) AND recommend the complete practical tech stack, core requirements, integrations/infrastructure, and clarifying questions needed to deliver the project.',
      'Be concrete and practical—avoid vague buzzwords. Distinguish clearly between technologies already given/requested ("requested") vs new technologies you recommend ("recommended").',
      'Return ONLY valid JSON with these exact keys:',
      '{',
      '  "projectTitle": string,',
      '  "summary": string,',
      '  "providedTechStack": string[],',
      '  "recommendedTechStack": [{ "category": string, "technology": string, "status": "requested" | "recommended", "reason": string }],',
      '  "coreRequirements": [{ "title": string, "category": string, "priority": "Must-Have" | "Should-Have" | "Nice-to-Have", "details": string }],',
      '  "integrationsAndInfra": string[],',
      '  "openQuestions": string[],',
      '  "deliverySnapshot": { "complexity": "Low" | "Medium" | "High", "rolesNeeded": string[], "mvpNotes": string },',
      '  "markdownSummary": string',
      '}',
      'Ensure "recommendedTechStack" covers key layers (Frontend, Backend, Database, Auth/Security, Hosting/CI, Testing, plus Payments/AI/Realtime if relevant to the brief).',
      'Make "markdownSummary" a clean, well-structured Markdown scope & architecture brief suitable for sharing with the team or client.',
    ].join('\n');

    const userPrompt = [
      dto.clientContext?.trim() ? `Client / Source: ${dto.clientContext.trim()}` : '',
      dto.constraints?.trim() ? `Constraints / Goals: ${dto.constraints.trim()}` : '',
      '=== EXISTING HUB CONTEXT ===',
      projectContextBlock,
      '',
      '=== CLIENT MESSAGE / PROJECT DETAILS ===',
      combinedBrief,
    ]
      .filter(Boolean)
      .join('\n');

    type RawBriefResponse = {
      projectTitle?: string;
      summary?: string;
      providedTechStack?: string[];
      recommendedTechStack?: Array<{
        category?: string;
        technology?: string;
        status?: string;
        reason?: string;
      }>;
      coreRequirements?: Array<{
        title?: string;
        category?: string;
        priority?: string;
        details?: string;
      }>;
      integrationsAndInfra?: string[];
      openQuestions?: string[];
      deliverySnapshot?: {
        complexity?: string;
        rolesNeeded?: string[];
        mvpNotes?: string;
      };
      markdownSummary?: string;
    };

    const { model, data: parsed } = await this.callGroqJson<RawBriefResponse>(
      systemPrompt,
      userPrompt,
      'project brief analysis',
    );

    const rawComplexity = parsed.deliverySnapshot?.complexity?.trim();
    const complexity: 'Low' | 'Medium' | 'High' =
      rawComplexity === 'Low' || rawComplexity === 'High' ? rawComplexity : 'Medium';

    const projectTitle =
      parsed.projectTitle?.trim() ||
      project?.name ||
      'Project Scope & Architecture Brief';

    return {
      model,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
      projectTitle,
      summary: parsed.summary?.trim() || '',
      providedTechStack: (parsed.providedTechStack ?? []).filter(Boolean),
      recommendedTechStack: (parsed.recommendedTechStack ?? []).map((item) => ({
        category: item.category?.trim() || 'Stack',
        technology: item.technology?.trim() || '',
        status: item.status === 'requested' ? ('requested' as const) : ('recommended' as const),
        reason: item.reason?.trim() || '',
      })),
      coreRequirements: (parsed.coreRequirements ?? []).map((req) => {
        const p = req.priority?.trim();
        const priority: 'Must-Have' | 'Should-Have' | 'Nice-to-Have' =
          p === 'Should-Have' || p === 'Nice-to-Have' ? p : 'Must-Have';
        return {
          title: req.title?.trim() || 'Requirement',
          category: req.category?.trim() || 'Functional',
          priority,
          details: req.details?.trim() || '',
        };
      }),
      integrationsAndInfra: (parsed.integrationsAndInfra ?? []).filter(Boolean),
      openQuestions: (parsed.openQuestions ?? []).filter(Boolean),
      deliverySnapshot: {
        complexity,
        rolesNeeded: (parsed.deliverySnapshot?.rolesNeeded ?? []).filter(Boolean),
        mvpNotes: parsed.deliverySnapshot?.mvpNotes?.trim() || '',
      },
      markdownSummary:
        parsed.markdownSummary?.trim() ||
        `# ${projectTitle}\n\n${parsed.summary?.trim() || ''}`,
    };
  }
}
