import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getGroqConfig, requestGroqChatCompletion } from '../../common/ai/groq-client.js';
import {
  Prisma,
  ProjectReleaseEnvironment,
  ProjectReleaseStatus,
  ReleaseChangeCategory,
  ReleaseNoteAudience,
  ReleaseNoteVisibility,
  ReleasePublicationStatus,
  ReleasePublishTarget,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { GithubService } from '../github/github.service.js';
import { SchedulerService } from '../scheduler/scheduler.service.js';
import type {
  AddManualChangeDto,
  ApprovalDecisionDto,
  CollectChangesDto,
  CollectPrsIntoReleaseDto,
  CreateReleaseDto,
  CreateReleaseFromPrDto,
  CreateReleaseTemplateDto,
  GenerateNotesDto,
  PublishReleaseDto,
  RepoAutomationDto,
  UpdateChangeDto,
  UpdateNoteDto,
  UpdateReleaseDto,
  UpdateReleaseTemplateDto,
} from './dto/releases.dto.js';

const CATEGORY_LABELS: Record<ReleaseChangeCategory, string> = {
  NEW_FEATURES: 'New Features',
  IMPROVEMENTS: 'Improvements',
  BUG_FIXES: 'Bug Fixes',
  PERFORMANCE: 'Performance',
  SECURITY: 'Security',
  INFRASTRUCTURE: 'Infrastructure',
  BREAKING_CHANGES: 'Breaking Changes',
  DEPRECATED: 'Deprecated Features',
  KNOWN_ISSUES: 'Known Issues',
  INTERNAL_CHANGES: 'Internal Changes',
};

function slugify(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base || `rel-tpl-${Date.now()}`;
}

function classifyChange(
  title: string,
  description = '',
  labels: string[] = [],
  workItemType = '',
): ReleaseChangeCategory {
  const text = `${title} ${description} ${labels.join(' ')} ${workItemType}`.toLowerCase();
  if (/breaking|major change|removed api/.test(text)) return 'BREAKING_CHANGES';
  if (/security|cve|vulnerability|xss|csrf|auth bypass|secret|token leak/.test(text)) {
    return 'SECURITY';
  }
  if (
    workItemType.toLowerCase() === 'bug' ||
    /\b(fix|bug|hotfix|patch|resolve|crash|error|defect|issue)\b/.test(text)
  ) {
    return 'BUG_FIXES';
  }
  if (/\b(perf|performance|latency|cache|optimiz|speed|memory)\b/.test(text)) {
    return 'PERFORMANCE';
  }
  if (
    /\b(infra|docker|ci\/cd|github action|pipeline|deploy|render|vercel|aws|terraform|k8s|migration|prisma|database)\b/.test(
      text,
    )
  ) {
    return 'INFRASTRUCTURE';
  }
  if (/\b(deprecate|deprecated|sunset)\b/.test(text)) return 'DEPRECATED';
  if (/\b(known issue|limitation)\b/.test(text)) return 'KNOWN_ISSUES';
  if (/\b(refactor|chore|lint|cleanup|internal|test|docs)\b/.test(text)) {
    return 'INTERNAL_CHANGES';
  }
  if (
    /\b(feat|feature|add|introduce|new|launch|create|implement)\b/.test(text) ||
    workItemType.toLowerCase() === 'user story' ||
    workItemType.toLowerCase() === 'feature'
  ) {
    return 'NEW_FEATURES';
  }
  return 'IMPROVEMENTS';
}

function inferVisibility(category: ReleaseChangeCategory): ReleaseNoteVisibility {
  if (category === 'INTERNAL_CHANGES' || category === 'INFRASTRUCTURE') {
    return 'INTERNAL_ONLY';
  }
  return 'PUBLIC';
}

function extractAzureTicketIds(text: string): number[] {
  const matches = new Set<number>();
  const regex = /(?:AB#|#)(\d{3,7})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(text)) !== null) {
    const num = Number(m[1]);
    if (!Number.isNaN(num)) matches.add(num);
  }
  return Array.from(matches);
}

function inferEnvironmentFromBranch(branch: string, isTag = false): ProjectReleaseEnvironment {
  if (isTag) return 'PRODUCTION';
  const lower = branch.toLowerCase();
  if (lower === 'main' || lower === 'master' || lower.includes('prod')) {
    return 'PRODUCTION';
  }
  if (lower.includes('stag')) return 'STAGING';
  return 'DEVELOPMENT';
}

@Injectable()
export class ReleasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly githubService: GithubService,
    private readonly schedulerService: SchedulerService,
  ) {}

  // ============================================================================
  // Workspace & Release CRUD
  // ============================================================================

  async getWorkspace(filters?: {
    projectId?: string;
    status?: string;
    search?: string;
  }) {
    const where: Prisma.ProjectReleaseWhereInput = {
      ...(filters?.projectId && filters.projectId !== 'ALL'
        ? { projectId: filters.projectId }
        : {}),
      ...(filters?.status && filters.status !== 'ALL'
        ? { status: filters.status as ProjectReleaseStatus }
        : {}),
      ...(filters?.search?.trim()
        ? {
            OR: [
              { name: { contains: filters.search.trim(), mode: 'insensitive' } },
              { version: { contains: filters.search.trim(), mode: 'insensitive' } },
              {
                project: {
                  name: { contains: filters.search.trim(), mode: 'insensitive' },
                },
              },
            ],
          }
        : {}),
    };

    const [releases, templates, projects, repositories, destinations, automationRules] =
      await Promise.all([
        this.prisma.projectRelease.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          include: {
            project: { select: { id: true, code: true, name: true } },
            repository: { select: { id: true, fullName: true, defaultBranch: true } },
            owner: { select: { id: true, name: true, email: true } },
            notes: {
              select: {
                id: true,
                audience: true,
                visibility: true,
                title: true,
                summary: true,
                markdownContent: true,
                versionNumber: true,
                isApproved: true,
                approvedVersion: true,
                lastGeneratedAt: true,
              },
            },
            publications: {
              orderBy: { createdAt: 'desc' },
              take: 6,
            },
            _count: {
              select: { changes: true, notes: true, publications: true, approvals: true },
            },
          },
        }),
        this.prisma.releaseTemplate.findMany({
          orderBy: [{ isSystem: 'desc' }, { updatedAt: 'desc' }],
          include: {
            project: { select: { id: true, code: true, name: true } },
          },
        }),
        this.prisma.project.findMany({
          orderBy: { name: 'asc' },
          select: {
            id: true,
            code: true,
            name: true,
            repositories: {
              select: { id: true, fullName: true, defaultBranch: true },
            },
          },
        }),
        this.prisma.repositoryConnection.findMany({
          orderBy: { fullName: 'asc' },
          select: {
            id: true,
            fullName: true,
            defaultBranch: true,
            projectId: true,
            project: { select: { id: true, code: true, name: true } },
            autoReleaseOnPush: true,
            autoReleaseBranches: true,
            autoPublishToGitHub: true,
            autoReleaseNotify: true,
            autoReleaseDestinationIds: true,
            githubWebhookId: true,
          },
        }),
        this.prisma.deliveryDestination.findMany({
          where: { isActive: true },
          orderBy: [{ channelType: 'asc' }, { name: 'asc' }],
          include: {
            project: { select: { id: true, code: true, name: true } },
          },
        }),
        this.prisma.automationRule.findMany({
          where: {
            eventType: { in: ['PR_MERGED', 'RELEASE_CREATED'] },
          },
          orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
          select: {
            id: true,
            name: true,
            eventType: true,
            isActive: true,
            projectId: true,
            destinations: {
              select: {
                destination: {
                  select: { id: true, name: true, channelType: true },
                },
              },
            },
          },
        }),
      ]);

    const stats = {
      total: releases.length,
      drafts: releases.filter(
        (r) =>
          r.status === 'DRAFT' ||
          r.status === 'COLLECTING_CHANGES' ||
          r.status === 'NOTES_GENERATED',
      ).length,
      awaitingApproval: releases.filter((r) => r.status === 'UNDER_REVIEW').length,
      published: releases.filter(
        (r) => r.status === 'PUBLISHED' || r.status === 'PARTIALLY_PUBLISHED',
      ).length,
    };

    const groqConfigured = Boolean(
      this.configService.get<string>('integrations.groqApiKey')?.trim(),
    );

    return {
      stats,
      groqConfigured,
      releases,
      templates,
      projects,
      repositories,
      destinations,
      automationRules,
    };
  }

  async getReleaseById(id: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id },
      include: {
        project: {
          select: { id: true, code: true, name: true, description: true },
        },
        repository: {
          select: { id: true, fullName: true, defaultBranch: true, url: true },
        },
        previousRelease: {
          select: { id: true, name: true, version: true, targetTag: true },
        },
        owner: { select: { id: true, name: true, email: true } },
        changes: {
          orderBy: [{ createdAt: 'desc' }, { prNumber: 'desc' }],
        },
        notes: {
          orderBy: { updatedAt: 'desc' },
          include: {
            template: { select: { id: true, name: true } },
            editedBy: { select: { id: true, name: true } },
            versions: {
              orderBy: { versionNumber: 'desc' },
              take: 10,
              include: {
                createdBy: { select: { id: true, name: true } },
              },
            },
          },
        },
        approvals: {
          orderBy: { createdAt: 'desc' },
          include: {
            reviewer: { select: { id: true, name: true } },
          },
        },
        publications: {
          orderBy: { createdAt: 'desc' },
          include: {
            destination: { select: { id: true, name: true, channelType: true } },
            publishedBy: { select: { id: true, name: true } },
          },
        },
        activities: {
          orderBy: { createdAt: 'desc' },
          take: 25,
          include: {
            actor: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!release) {
      throw new NotFoundException('Release not found');
    }

    return release;
  }

  async createRelease(dto: CreateReleaseDto, userId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: dto.projectId },
      include: { repositories: { take: 1, select: { id: true, defaultBranch: true } } },
    });
    if (!project) {
      throw new NotFoundException('Project not found');
    }

    const existing = await this.prisma.projectRelease.findUnique({
      where: {
        projectId_version_environment: {
          projectId: dto.projectId,
          version: dto.version,
          environment: dto.environment,
        },
      },
    });
    if (existing) {
      throw new BadRequestException(
        `Release ${dto.version} (${dto.environment}) already exists for ${project.name}.`,
      );
    }

    const repositoryId = dto.repositoryId || project.repositories[0]?.id || null;
    const sourceBranch = dto.sourceBranch || project.repositories[0]?.defaultBranch || null;

    const release = await this.prisma.projectRelease.create({
      data: {
        projectId: dto.projectId,
        name: dto.name,
        version: dto.version,
        releaseType: dto.releaseType,
        environment: dto.environment,
        repositoryId,
        sourceBranch,
        previousVersion: dto.previousVersion || null,
        previousReleaseId: dto.previousReleaseId || null,
        targetTag: dto.targetTag || null,
        commitRange: dto.commitRange || null,
        plannedDate: dto.plannedDate ? new Date(dto.plannedDate) : null,
        ownerId: userId,
        status: 'DRAFT',
      },
    });

    await this.logReleaseActivity(
      release.id,
      'RELEASE_CREATED',
      `Created release ${release.name} (${release.version}) for ${project.name}.`,
      userId,
    );

    if (dto.autoCollect) {
      await this.collectChanges(
        release.id,
        {
          baseRef: dto.previousVersion || null,
          headRef: dto.targetTag || sourceBranch || null,
          includeGitHub: true,
          includeAzure: true,
        },
        userId,
      );
    }

    return this.getReleaseById(release.id);
  }

  async updateRelease(id: string, dto: UpdateReleaseDto, userId: string) {
    const existing = await this.prisma.projectRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release not found');

    const updated = await this.prisma.projectRelease.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.version !== undefined ? { version: dto.version } : {}),
        ...(dto.releaseType !== undefined ? { releaseType: dto.releaseType } : {}),
        ...(dto.environment !== undefined ? { environment: dto.environment } : {}),
        ...(dto.status !== undefined ? { status: dto.status } : {}),
        ...(dto.deploymentStatus !== undefined ? { deploymentStatus: dto.deploymentStatus } : {}),
        ...(dto.qaSignOffStatus !== undefined ? { qaSignOffStatus: dto.qaSignOffStatus } : {}),
        ...(dto.qaSummary !== undefined ? { qaSummary: dto.qaSummary || null } : {}),
        ...(dto.linkedRequirements !== undefined
          ? { linkedRequirements: dto.linkedRequirements }
          : {}),
        ...(dto.repositoryId !== undefined ? { repositoryId: dto.repositoryId || null } : {}),
        ...(dto.sourceBranch !== undefined ? { sourceBranch: dto.sourceBranch || null } : {}),
        ...(dto.previousVersion !== undefined
          ? { previousVersion: dto.previousVersion || null }
          : {}),
        ...(dto.targetTag !== undefined ? { targetTag: dto.targetTag || null } : {}),
        ...(dto.commitRange !== undefined ? { commitRange: dto.commitRange || null } : {}),
        ...(dto.buildNumber !== undefined ? { buildNumber: dto.buildNumber || null } : {}),
        ...(dto.deploymentUrl !== undefined ? { deploymentUrl: dto.deploymentUrl || null } : {}),
        ...(dto.plannedDate !== undefined
          ? { plannedDate: dto.plannedDate ? new Date(dto.plannedDate) : null }
          : {}),
        ...(dto.deployedAt !== undefined
          ? { deployedAt: dto.deployedAt ? new Date(dto.deployedAt) : null }
          : {}),
      },
    });

    await this.logReleaseActivity(
      id,
      'RELEASE_UPDATED',
      `Updated release metadata/status (${updated.status}).`,
      userId,
    );

    return this.getReleaseById(id);
  }

  async deleteRelease(id: string) {
    const existing = await this.prisma.projectRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release not found');
    await this.prisma.projectRelease.delete({ where: { id } });
    return { deleted: true, id };
  }

  // ============================================================================
  // Manual Branch & Latest Merged PR Inspector + Release Creation
  // ============================================================================

  async getRepositoryRefs(userId: string, repoId: string) {
    return this.githubService.getRepoBranchesAndTags(userId, repoId);
  }

  async getGitHubReleases(userId: string, repoId: string, page = 1) {
    return this.githubService.getRepositoryGitHubReleases(userId, repoId, page);
  }

  async syncGitHubReleasesToDashboard(userId: string, repoId: string) {
    return this.githubService.syncRepositoryReleasesToDashboard(userId, repoId);
  }

  async getLatestMergedPr(
    userId: string,
    repoId: string,
    branch?: string,
    prNumber?: number,
    page = 1,
  ) {
    const result = await this.githubService.getLatestMergedPrOnBranch(
      userId,
      repoId,
      branch,
      prNumber,
      page,
    );

    const ticketIds = new Set<number>();
    if (result.latestPr) {
      for (const tid of extractAzureTicketIds(
        `${result.latestPr.title} ${result.latestPr.body}`,
      )) {
        ticketIds.add(tid);
      }
      for (const c of result.latestPr.commits) {
        for (const tid of extractAzureTicketIds(c.message)) {
          ticketIds.add(tid);
        }
      }
    }
    for (const c of result.recentCommits) {
      for (const tid of extractAzureTicketIds(c.fullMessage)) {
        ticketIds.add(tid);
      }
    }

    const linkedWorkItems =
      ticketIds.size > 0
        ? await this.prisma.azureWorkItem.findMany({
            where: {
              projectId: result.projectId,
              externalId: { in: Array.from(ticketIds) },
            },
            select: {
              externalId: true,
              title: true,
              workItemType: true,
              state: true,
              assignedTo: true,
              url: true,
            },
          })
        : [];

    return {
      ...result,
      linkedWorkItems,
    };
  }

  async createReleaseFromPrOrBranch(dto: CreateReleaseFromPrDto, userId: string) {
    const selectedPrNumbers = Array.from(
      new Set([
        ...(dto.prNumbers ?? []),
        ...(dto.prNumber ? [dto.prNumber] : []),
      ]),
    );
    const primaryPrNum = selectedPrNumbers[0];

    const fetched = await this.getLatestMergedPr(
      userId,
      dto.repositoryId,
      dto.branch,
      primaryPrNum,
    );

    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: dto.repositoryId },
      include: { project: { select: { id: true, name: true, code: true } } },
    });
    if (!repo) throw new NotFoundException('Repository not found');

    const environment =
      dto.environment ?? inferEnvironmentFromBranch(fetched.selectedBranch);

    const effectivePrNumbers =
      selectedPrNumbers.length > 0
        ? selectedPrNumbers
        : fetched.latestPr
          ? [fetched.latestPr.number]
          : [];

    const shortSha = (
      fetched.latestPr?.mergeCommitSha ??
      fetched.recentCommits[0]?.sha ??
      Date.now().toString(36)
    ).slice(0, 7);

    const defaultVersion =
      effectivePrNumbers.length > 1
        ? `v${new Date().toISOString().slice(0, 10).replace(/-/g, '.')}-${effectivePrNumbers.length}prs`
        : effectivePrNumbers.length === 1
          ? `v${new Date().toISOString().slice(0, 10).replace(/-/g, '.')}-pr${effectivePrNumbers[0]}`
          : `v${new Date().toISOString().slice(0, 10).replace(/-/g, '.')}-${shortSha}`;

    let version = dto.version?.trim() || defaultVersion;
    const conflict = await this.prisma.projectRelease.findUnique({
      where: {
        projectId_version_environment: {
          projectId: repo.projectId,
          version,
          environment,
        },
      },
      select: { id: true },
    });
    if (conflict) {
      version = `${version}-${Date.now().toString(36).slice(-3)}`;
    }

    const releaseName =
      dto.name?.trim() ||
      (effectivePrNumbers.length > 1
        ? `${repo.repo} · ${effectivePrNumbers.length} PRs (${fetched.selectedBranch})`
        : fetched.latestPr
          ? `${repo.repo} · PR #${fetched.latestPr.number}: ${fetched.latestPr.title}`.slice(0, 130)
          : `${repo.repo} · ${fetched.selectedBranch} (${shortSha})`);

    const release = await this.prisma.projectRelease.create({
      data: {
        projectId: repo.projectId,
        repositoryId: repo.id,
        name: releaseName,
        version,
        releaseType: effectivePrNumbers.length > 0 ? 'MINOR' : 'PATCH',
        environment,
        sourceBranch: fetched.selectedBranch,
        targetTag: version,
        commitRange: shortSha,
        ownerId: userId,
        status: 'COLLECTING_CHANGES',
      },
    });

    const addedCount = await this.insertPrsAndCommitsIntoRelease({
      releaseId: release.id,
      userId,
      repo: { id: repo.id, projectId: repo.projectId, fullName: repo.fullName },
      branch: fetched.selectedBranch,
      prNumbers: effectivePrNumbers,
      commitShas: dto.commitShas ?? [],
      fallbackPr: fetched.latestPr,
      recentCommits: fetched.recentCommits,
    });

    await this.prisma.projectRelease.update({
      where: { id: release.id },
      data: { changesSnapshotAt: new Date() },
    });

    if (dto.generateNotesNow && addedCount > 0) {
      return this.generateNotes(
        release.id,
        {
          audience: 'INTERNAL',
          customInstructions:
            effectivePrNumbers.length > 0
              ? `Summarize PR(s) #${effectivePrNumbers.join(', #')} merged into ${fetched.selectedBranch}.`
              : `Summarize recent commits on ${fetched.selectedBranch}.`,
        },
        userId,
      );
    }

    return this.getReleaseById(release.id);
  }

  async collectPrsIntoRelease(
    releaseId: string,
    dto: CollectPrsIntoReleaseDto,
    userId: string,
  ) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id: releaseId },
      include: { repository: true },
    });
    if (!release) throw new NotFoundException('Release not found');
    if (!release.repository) {
      throw new BadRequestException('Connect a GitHub repository to this release first.');
    }

    const branch = dto.branch || release.sourceBranch || release.repository.defaultBranch;
    const fetched = await this.githubService.getLatestMergedPrOnBranch(
      userId,
      release.repository.id,
      branch,
      dto.prNumbers[0],
    );

    const addedCount = await this.insertPrsAndCommitsIntoRelease({
      releaseId: release.id,
      userId,
      repo: {
        id: release.repository.id,
        projectId: release.projectId,
        fullName: release.repository.fullName,
      },
      branch: fetched.selectedBranch,
      prNumbers: dto.prNumbers,
      commitShas: dto.commitShas,
      fallbackPr: null,
      recentCommits: fetched.recentCommits,
    });

    await this.prisma.projectRelease.update({
      where: { id: release.id },
      data: { changesSnapshotAt: new Date() },
    });

    await this.logReleaseActivity(
      release.id,
      'COLLECTED_CHANGES',
      `Added ${addedCount} change(s) from ${fetched.selectedBranch}.`,
      userId,
    );

    return {
      addedCount,
      release: await this.getReleaseById(release.id),
    };
  }

  private async insertPrsAndCommitsIntoRelease(params: {
    releaseId: string;
    userId: string;
    repo: { id: string; projectId: string; fullName: string };
    branch: string;
    prNumbers: number[];
    commitShas: string[];
    fallbackPr: Awaited<ReturnType<GithubService['getLatestMergedPrOnBranch']>>['latestPr'];
    recentCommits: Awaited<
      ReturnType<GithubService['getLatestMergedPrOnBranch']>
    >['recentCommits'];
  }): Promise<number> {
    const existing = await this.prisma.projectReleaseChange.findMany({
      where: { releaseId: params.releaseId },
      select: { prNumber: true, commitSha: true, workItemId: true },
    });
    const seenPrs = new Set(existing.map((c) => c.prNumber).filter((n): n is number => n !== null));
    const seenCommits = new Set(
      existing.map((c) => c.commitSha).filter((s): s is string => Boolean(s)),
    );
    const seenTickets = new Set(
      existing.map((c) => c.workItemId).filter((n): n is number => n !== null),
    );
    const referencedTickets = new Set<number>();
    let addedCount = 0;

    for (const prNum of params.prNumbers) {
      if (seenPrs.has(prNum)) continue;
      const prDetails =
        params.fallbackPr && params.fallbackPr.number === prNum
          ? params.fallbackPr
          : await this.githubService
              .getPullRequestWithCommits(params.userId, params.repo.fullName, prNum)
              .catch(() => null);
      if (!prDetails) continue;

      seenPrs.add(prNum);
      for (const tid of extractAzureTicketIds(`${prDetails.title} ${prDetails.body}`)) {
        referencedTickets.add(tid);
      }
      const prCategory = classifyChange(prDetails.title, prDetails.body, prDetails.labels);
      const commitBullets = prDetails.commits
        .map((c) => `- ${c.message.split('\n')[0]} (${c.sha.slice(0, 7)} by ${c.author})`)
        .join('\n');
      const fullDesc = `Merged PR #${prDetails.number} (\`${prDetails.headBranch}\` -> \`${prDetails.baseBranch}\`) by @${prDetails.author}\n\n${prDetails.body || ''}${commitBullets ? `\n\nIncluded Commits:\n${commitBullets}` : ''}`.slice(
        0,
        1500,
      );

      await this.prisma.projectReleaseChange.create({
        data: {
          releaseId: params.releaseId,
          sourceType: 'GITHUB_PR',
          category: prCategory,
          aiSuggestedCategory: prCategory,
          visibility: inferVisibility(prCategory),
          title: `PR #${prDetails.number}: ${prDetails.title}`.slice(0, 195),
          description: fullDesc,
          author: prDetails.author,
          externalRef: `#${prDetails.number}`,
          externalUrl: prDetails.htmlUrl,
          prNumber: prDetails.number,
          commitSha: prDetails.mergeCommitSha ?? null,
        },
      });
      addedCount++;

      for (const c of prDetails.commits.slice(0, 20)) {
        for (const tid of extractAzureTicketIds(c.message)) {
          referencedTickets.add(tid);
        }
        if (seenCommits.has(c.sha)) continue;
        seenCommits.add(c.sha);
        const firstLine = c.message.split('\n')[0]?.trim() || c.sha.slice(0, 7);
        const cat = classifyChange(firstLine, c.message);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: params.releaseId,
            sourceType: 'GITHUB_COMMIT',
            category: cat,
            aiSuggestedCategory: cat,
            visibility: inferVisibility(cat),
            title: firstLine.slice(0, 190),
            description: c.message.length > firstLine.length ? c.message.slice(0, 800) : null,
            author: c.author,
            externalRef: c.sha.slice(0, 7),
            externalUrl: c.htmlUrl,
            commitSha: c.sha,
          },
        });
        addedCount++;
      }
    }

    const commitCandidates =
      params.commitShas.length > 0
        ? params.recentCommits.filter((c) => params.commitShas.includes(c.sha))
        : params.prNumbers.length === 0
          ? params.recentCommits.slice(0, 15)
          : [];

    for (const c of commitCandidates) {
      for (const tid of extractAzureTicketIds(c.fullMessage)) {
        referencedTickets.add(tid);
      }
      if (seenCommits.has(c.sha)) continue;
      seenCommits.add(c.sha);
      const cat = classifyChange(c.message, c.fullMessage);
      await this.prisma.projectReleaseChange.create({
        data: {
          releaseId: params.releaseId,
          sourceType: 'GITHUB_COMMIT',
          category: cat,
          aiSuggestedCategory: cat,
          visibility: inferVisibility(cat),
          title: c.message.slice(0, 190),
          description:
            c.fullMessage.length > c.message.length ? c.fullMessage.slice(0, 800) : null,
          author: c.author,
          externalRef: c.shortSha,
          externalUrl: c.htmlUrl,
          commitSha: c.sha,
        },
      });
      addedCount++;
    }

    const missingTickets = Array.from(referencedTickets).filter((t) => !seenTickets.has(t));
    if (missingTickets.length > 0) {
      const workItems = await this.prisma.azureWorkItem.findMany({
        where: {
          projectId: params.repo.projectId,
          externalId: { in: missingTickets },
        },
      });
      for (const wi of workItems) {
        seenTickets.add(wi.externalId);
        const cat = classifyChange(wi.title, '', [], wi.workItemType);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: params.releaseId,
            sourceType: 'AZURE_WORK_ITEM',
            category: cat,
            aiSuggestedCategory: cat,
            visibility: inferVisibility(cat),
            title: wi.title,
            description: `Azure Boards ${wi.workItemType} · ${wi.state}`,
            author: wi.assignedTo,
            externalRef: `AB#${wi.externalId}`,
            externalUrl: wi.url,
            workItemId: wi.externalId,
          },
        });
        addedCount++;
      }
    }

    return addedCount;
  }

  // ============================================================================
  // Change Collection Engine
  // ============================================================================

  async collectChanges(id: string, dto: CollectChangesDto, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id },
      include: { repository: true, changes: true },
    });
    if (!release) throw new NotFoundException('Release not found');

    await this.prisma.projectRelease.update({
      where: { id },
      data: { status: 'COLLECTING_CHANGES' },
    });

    const existingPrNumbers = new Set(
      release.changes.filter((c) => c.prNumber !== null).map((c) => c.prNumber as number),
    );
    const existingCommits = new Set(
      release.changes.filter((c) => c.commitSha).map((c) => c.commitSha as string),
    );
    const existingWorkItems = new Set(
      release.changes.filter((c) => c.workItemId !== null).map((c) => c.workItemId as number),
    );

    const referencedTicketIds = new Set<number>();
    let addedCount = 0;

    if (dto.includeGitHub && release.repository) {
      const baseRef = dto.baseRef ?? release.previousVersion;
      const headRef = dto.headRef ?? release.sourceBranch ?? release.repository.defaultBranch;

      const ghData = await this.githubService.collectReleaseChangesFromGitHub({
        userId,
        fullName: release.repository.fullName,
        baseRef,
        headRef,
      });

      for (const pr of ghData.pullRequests) {
        for (const tid of extractAzureTicketIds(`${pr.title} ${pr.body}`)) {
          referencedTicketIds.add(tid);
        }
        if (existingPrNumbers.has(pr.number)) continue;
        existingPrNumbers.add(pr.number);

        const suggested = classifyChange(pr.title, pr.body, pr.labels);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: id,
            sourceType: 'GITHUB_PR',
            category: suggested,
            aiSuggestedCategory: suggested,
            visibility: inferVisibility(suggested),
            title: pr.title,
            description: pr.body ? pr.body.slice(0, 1200) : null,
            author: pr.author,
            externalRef: `#${pr.number}`,
            externalUrl: pr.htmlUrl,
            prNumber: pr.number,
            commitSha: pr.mergeCommitSha,
            rawMetadata: { labels: pr.labels, mergedAt: pr.mergedAt },
          },
        });
        addedCount += 1;
      }

      for (const c of ghData.commits.slice(0, 20)) {
        const firstLine = c.message.split('\n')[0]?.trim() || c.sha.slice(0, 7);
        for (const tid of extractAzureTicketIds(c.message)) {
          referencedTicketIds.add(tid);
        }
        if (/^Merge pull request #\d+/i.test(firstLine)) continue;
        if (existingCommits.has(c.sha)) continue;
        existingCommits.add(c.sha);

        const suggested = classifyChange(firstLine, c.message);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: id,
            sourceType: 'GITHUB_COMMIT',
            category: suggested,
            aiSuggestedCategory: suggested,
            visibility: inferVisibility(suggested),
            title: firstLine.slice(0, 190),
            description: c.message.length > firstLine.length ? c.message.slice(0, 800) : null,
            author: c.author,
            externalRef: c.sha.slice(0, 7),
            externalUrl: c.htmlUrl,
            commitSha: c.sha,
          },
        });
        addedCount += 1;
      }
    }

    if (dto.includeAzure) {
      const workItems = await this.prisma.azureWorkItem.findMany({
        where: {
          projectId: release.projectId,
          ...(referencedTicketIds.size > 0
            ? {
                OR: [
                  { externalId: { in: Array.from(referencedTicketIds) } },
                  { state: { in: ['Done', 'Closed', 'Resolved', 'Ready for QA', 'Active'] } },
                ],
              }
            : {
                state: { in: ['Done', 'Closed', 'Resolved', 'Ready for QA'] },
              }),
        },
        orderBy: { updatedAt: 'desc' },
        take: 25,
      });

      for (const wi of workItems) {
        if (existingWorkItems.has(wi.externalId)) continue;
        existingWorkItems.add(wi.externalId);
        const suggested = classifyChange(wi.title, '', [], wi.workItemType);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: id,
            sourceType: 'AZURE_WORK_ITEM',
            category: suggested,
            aiSuggestedCategory: suggested,
            visibility: inferVisibility(suggested),
            title: wi.title,
            description: `Azure Boards ${wi.workItemType} · State: ${wi.state}`,
            author: wi.assignedTo,
            externalRef: `AB#${wi.externalId}`,
            externalUrl: wi.url,
            workItemId: wi.externalId,
          },
        });
        addedCount += 1;
      }
    }

    await this.prisma.projectRelease.update({
      where: { id },
      data: {
        changesSnapshotAt: new Date(),
        status: release.status === 'DRAFT' ? 'COLLECTING_CHANGES' : release.status,
      },
    });

    await this.logReleaseActivity(
      id,
      'CHANGES_COLLECTED',
      `Collected ${addedCount} change(s) from GitHub & Azure Boards.`,
      userId,
    );

    return this.getReleaseById(id);
  }

  async addManualChange(releaseId: string, dto: AddManualChangeDto, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({ where: { id: releaseId } });
    if (!release) throw new NotFoundException('Release not found');

    await this.prisma.projectReleaseChange.create({
      data: {
        releaseId,
        sourceType: 'MANUAL',
        category: dto.category,
        visibility: dto.visibility,
        title: dto.title,
        description: dto.description || null,
        externalRef: dto.externalRef || 'MANUAL',
        isManual: true,
      },
    });

    await this.logReleaseActivity(
      releaseId,
      'MANUAL_CHANGE_ADDED',
      `Added manual change: ${dto.title}`,
      userId,
    );

    return this.getReleaseById(releaseId);
  }

  async updateChange(releaseId: string, changeId: string, dto: UpdateChangeDto) {
    const existing = await this.prisma.projectReleaseChange.findFirst({
      where: { id: changeId, releaseId },
    });
    if (!existing) throw new NotFoundException('Change entry not found');

    await this.prisma.projectReleaseChange.update({
      where: { id: changeId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
        ...(dto.isExcluded !== undefined ? { isExcluded: dto.isExcluded } : {}),
      },
    });

    return this.getReleaseById(releaseId);
  }

  async deleteChange(releaseId: string, changeId: string) {
    const existing = await this.prisma.projectReleaseChange.findFirst({
      where: { id: changeId, releaseId },
    });
    if (!existing) throw new NotFoundException('Change entry not found');
    await this.prisma.projectReleaseChange.delete({ where: { id: changeId } });
    return this.getReleaseById(releaseId);
  }

  // ============================================================================
  // AI Release Notes Generation & Editing
  // ============================================================================

  async generateNotes(releaseId: string, dto: GenerateNotesDto, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id: releaseId },
      include: {
        project: { select: { name: true, code: true } },
        changes: {
          where: { isExcluded: false },
          orderBy: [{ category: 'asc' }, { createdAt: 'asc' }],
        },
      },
    });
    if (!release) throw new NotFoundException('Release not found');

    const eligibleChanges =
      dto.audience === 'USER_FACING'
        ? release.changes.filter((c) => c.visibility === 'PUBLIC')
        : release.changes;

    if (eligibleChanges.length === 0) {
      throw new BadRequestException(
        'No eligible changes found. Fetch merged PRs/commits or add a manual change first.',
      );
    }

    const template = dto.templateId
      ? await this.prisma.releaseTemplate.findUnique({ where: { id: dto.templateId } })
      : await this.prisma.releaseTemplate.findFirst({
          where: {
            OR: [{ defaultAudience: dto.audience }, { isSystem: true }],
          },
          orderBy: { isSystem: 'asc' },
        });

    const { apiKey: groqKey, model: groqModel } = getGroqConfig(this.configService);

    let generatedTitle = `${release.project.name} ${release.version}`;
    let generatedSummary = `Release ${release.version} (${release.environment}) includes ${eligibleChanges.length} documented change(s).`;
    let generatedMarkdown = '';

    if (groqKey) {
      try {
        const aiPayload = await this.callGroqForReleaseNotes({
          groqKey,
          groqModel,
          releaseName: release.name,
          projectName: release.project.name,
          version: release.version,
          environment: release.environment,
          audience: dto.audience,
          templateBody: template?.templateBody ?? null,
          customInstructions: dto.customInstructions ?? null,
          changes: eligibleChanges.map((c) => ({
            category: CATEGORY_LABELS[c.category],
            sourceType: c.sourceType,
            ref: c.externalRef ?? c.sourceType,
            title: c.title,
            description: c.description ?? '',
            visibility: c.visibility,
          })),
        });
        generatedTitle = aiPayload.title || generatedTitle;
        generatedSummary = aiPayload.summary || generatedSummary;
        generatedMarkdown = aiPayload.markdownContent || '';
      } catch {
        // Fallback to clean structured Markdown below
      }
    }

    if (!generatedMarkdown) {
      const grouped = new Map<ReleaseChangeCategory, typeof eligibleChanges>();
      for (const c of eligibleChanges) {
        const list = grouped.get(c.category) ?? [];
        list.push(c);
        grouped.set(c.category, list);
      }
      const sectionBlocks: string[] = [
        `# ${generatedTitle}`,
        '',
        '## Release Summary',
        generatedSummary,
      ];
      for (const [cat, items] of grouped.entries()) {
        sectionBlocks.push('', `## ${CATEGORY_LABELS[cat]}`);
        for (const item of items) {
          const refLabel = item.externalRef ? ` (${item.externalRef})` : '';
          sectionBlocks.push(`- ${item.title}${refLabel}`);
        }
      }
      generatedMarkdown = sectionBlocks.join('\n');
    }

    const visibility: ReleaseNoteVisibility =
      dto.audience === 'USER_FACING' ? 'PUBLIC' : 'INTERNAL_ONLY';

    const existingNote = await this.prisma.projectReleaseNote.findUnique({
      where: {
        releaseId_audience: {
          releaseId,
          audience: dto.audience,
        },
      },
    });

    const nextVersionNumber = existingNote ? existingNote.versionNumber + 1 : 1;

    const note = await this.prisma.projectReleaseNote.upsert({
      where: {
        releaseId_audience: {
          releaseId,
          audience: dto.audience,
        },
      },
      update: {
        title: generatedTitle,
        summary: generatedSummary,
        markdownContent: generatedMarkdown,
        versionNumber: nextVersionNumber,
        visibility,
        isApproved: false,
        approvedVersion: null,
        templateId: template?.id ?? null,
        lastGeneratedAt: new Date(),
        editedById: userId,
      },
      create: {
        releaseId,
        audience: dto.audience,
        visibility,
        title: generatedTitle,
        summary: generatedSummary,
        markdownContent: generatedMarkdown,
        versionNumber: 1,
        templateId: template?.id ?? null,
        lastGeneratedAt: new Date(),
        editedById: userId,
      },
    });

    await this.prisma.projectReleaseNoteVersion.create({
      data: {
        noteId: note.id,
        versionNumber: note.versionNumber,
        title: note.title,
        summary: note.summary,
        markdownContent: note.markdownContent,
        changeSummary: groqKey
          ? `AI generated (${dto.audience})`
          : `Generated from ${eligibleChanges.length} change(s)`,
        createdById: userId,
      },
    });

    await this.prisma.projectRelease.update({
      where: { id: releaseId },
      data: {
        status:
          release.status === 'PUBLISHED' || release.status === 'PARTIALLY_PUBLISHED'
            ? release.status
            : 'NOTES_GENERATED',
      },
    });

    await this.logReleaseActivity(
      releaseId,
      'NOTES_GENERATED',
      `Generated ${dto.audience} release notes (v${note.versionNumber}).`,
      userId,
    );

    return this.getReleaseById(releaseId);
  }

  async updateNote(releaseId: string, noteId: string, dto: UpdateNoteDto, userId: string) {
    const existing = await this.prisma.projectReleaseNote.findFirst({
      where: { id: noteId, releaseId },
    });
    if (!existing) throw new NotFoundException('Release note not found');

    const nextVersion = existing.versionNumber + 1;
    const updated = await this.prisma.projectReleaseNote.update({
      where: { id: noteId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.summary !== undefined ? { summary: dto.summary } : {}),
        markdownContent: dto.markdownContent,
        ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
        versionNumber: nextVersion,
        isApproved: false,
        approvedVersion: null,
        editedById: userId,
      },
    });

    await this.prisma.projectReleaseNoteVersion.create({
      data: {
        noteId: updated.id,
        versionNumber: nextVersion,
        title: updated.title,
        summary: updated.summary,
        markdownContent: updated.markdownContent,
        changeSummary: dto.changeSummary || 'Edited in Release Notes workspace',
        createdById: userId,
      },
    });

    await this.logReleaseActivity(
      releaseId,
      'NOTE_EDITED',
      `Saved ${updated.audience} note revision v${nextVersion}.`,
      userId,
    );

    return this.getReleaseById(releaseId);
  }

  // ============================================================================
  // Review & Approval Workflow
  // ============================================================================

  async submitForReview(releaseId: string, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id: releaseId },
      include: { notes: true },
    });
    if (!release) throw new NotFoundException('Release not found');
    if (release.notes.length === 0) {
      throw new BadRequestException('Generate release notes before submitting for review.');
    }

    await this.prisma.projectRelease.update({
      where: { id: releaseId },
      data: { status: 'UNDER_REVIEW' },
    });

    await this.prisma.projectReleaseApproval.create({
      data: {
        releaseId,
        noteId: release.notes[0].id,
        noteVersion: release.notes[0].versionNumber,
        decision: 'PENDING',
        comment: 'Submitted for review.',
      },
    });

    await this.logReleaseActivity(
      releaseId,
      'SUBMITTED_FOR_REVIEW',
      'Submitted release notes for review.',
      userId,
    );

    return this.getReleaseById(releaseId);
  }

  async decideApproval(releaseId: string, dto: ApprovalDecisionDto, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id: releaseId },
      include: { notes: true },
    });
    if (!release) throw new NotFoundException('Release not found');
    if (release.notes.length === 0) {
      throw new BadRequestException('No release notes found to approve.');
    }

    const targetNote = dto.noteId
      ? release.notes.find((n) => n.id === dto.noteId) ?? release.notes[0]
      : release.notes[0];

    await this.prisma.projectReleaseApproval.create({
      data: {
        releaseId,
        noteId: targetNote.id,
        noteVersion: targetNote.versionNumber,
        decision: dto.decision,
        comment: dto.comment || null,
        reviewerId: userId,
        decidedAt: new Date(),
      },
    });

    if (dto.decision === 'APPROVED') {
      await this.prisma.projectReleaseNote.update({
        where: { id: targetNote.id },
        data: { isApproved: true, approvedVersion: targetNote.versionNumber },
      });
      await this.prisma.projectRelease.update({
        where: { id: releaseId },
        data: { status: 'APPROVED' },
      });
      await this.logReleaseActivity(
        releaseId,
        'RELEASE_APPROVED',
        `Approved ${targetNote.audience} release notes (v${targetNote.versionNumber}).`,
        userId,
      );
    } else {
      await this.prisma.projectReleaseNote.update({
        where: { id: targetNote.id },
        data: { isApproved: false, approvedVersion: null },
      });
      await this.prisma.projectRelease.update({
        where: { id: releaseId },
        data: { status: 'NOTES_GENERATED' },
      });
      await this.logReleaseActivity(
        releaseId,
        `RELEASE_${dto.decision}`,
        `${dto.decision.replace(/_/g, ' ')}: ${dto.comment || 'Feedback logged.'}`,
        userId,
      );
    }

    return this.getReleaseById(releaseId);
  }

  // ============================================================================
  // Multi-Destination Publishing (GitHub + Project Channels + Changelog)
  // ============================================================================

  async publishRelease(releaseId: string, dto: PublishReleaseDto, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id: releaseId },
      include: {
        project: { select: { id: true, name: true, code: true } },
        repository: true,
        notes: true,
      },
    });
    if (!release) throw new NotFoundException('Release not found');

    const note =
      release.notes.find((n) => n.audience === dto.audience) ?? release.notes[0];
    if (!note) {
      throw new BadRequestException('Generate release notes before publishing.');
    }

    if (
      !dto.publishToChangelog &&
      !dto.publishToGitHub &&
      dto.destinationIds.length === 0
    ) {
      throw new BadRequestException(
        'Select at least one destination (Changelog, GitHub Releases, or a Project Channel).',
      );
    }

    const alreadyPublished = await this.prisma.projectReleasePublication.findMany({
      where: { releaseId, status: 'PUBLISHED' },
      select: { targetType: true, destinationId: true },
    });
    const isAlreadyPublished = (targetType: ReleasePublishTarget, destId?: string) =>
      alreadyPublished.some(
        (p) => p.targetType === targetType && (destId ? p.destinationId === destId : true),
      );

    if (dto.publishToChangelog && (dto.forceRepublish || !isAlreadyPublished('INTERNAL_CHANGELOG'))) {
      const key = `${releaseId}:${note.id}:v${note.versionNumber}:INTERNAL_CHANGELOG`;
      await this.upsertPublicationAndMark(
        {
          releaseId,
          noteId: note.id,
          noteVersion: note.versionNumber,
          targetType: 'INTERNAL_CHANGELOG',
          targetName: 'Internal Engineering Changelog',
          idempotencyKey: key,
          publishedById: userId,
        },
        { ok: true, message: 'Published to Engineering Changelog.' },
      );
    }

    if (dto.publishToGitHub && (dto.forceRepublish || !isAlreadyPublished('GITHUB_RELEASE'))) {
      const key = `${releaseId}:${note.id}:v${note.versionNumber}:GITHUB_RELEASE`;
      if (!release.repository) {
        await this.upsertPublicationAndMark(
          {
            releaseId,
            noteId: note.id,
            noteVersion: note.versionNumber,
            targetType: 'GITHUB_RELEASE',
            targetName: 'GitHub Releases',
            idempotencyKey: key,
            publishedById: userId,
          },
          { ok: false, error: 'No GitHub repository linked to this release.' },
        );
      } else {
        const existingGhPub = await this.prisma.projectReleasePublication.findFirst({
          where: {
            releaseId,
            targetType: 'GITHUB_RELEASE',
            externalReleaseId: { not: null },
          },
          orderBy: { createdAt: 'desc' },
        });
        const tagName =
          release.targetTag ||
          (release.version.startsWith('v') ? release.version : `v${release.version}`);
        const ghResult = await this.githubService.publishReleaseToGitHub({
          userId,
          fullName: release.repository.fullName,
          tagName,
          name: `${release.name} (${release.version})`,
          body: note.markdownContent,
          targetCommitish: release.sourceBranch || release.repository.defaultBranch,
          draft: dto.githubDraft,
          prerelease: dto.githubPrerelease || release.releaseType === 'BETA',
          existingExternalReleaseId: existingGhPub?.externalReleaseId ?? null,
        });
        await this.upsertPublicationAndMark(
          {
            releaseId,
            noteId: note.id,
            noteVersion: note.versionNumber,
            targetType: 'GITHUB_RELEASE',
            targetName: `GitHub Release (${release.repository.fullName})`,
            idempotencyKey: key,
            publishedById: userId,
          },
          ghResult.ok
            ? {
                ok: true,
                message: `GitHub Release published (${release.repository.fullName})`,
                externalUrl: ghResult.htmlUrl,
                externalReleaseId: ghResult.id,
              }
            : { ok: false, error: ghResult.error },
        );
      }
    }

    if (dto.destinationIds.length > 0) {
      const targetDestIds = dto.forceRepublish
        ? dto.destinationIds
        : dto.destinationIds.filter(
            (id) => !alreadyPublished.some((p) => p.destinationId === id),
          );

      const destinations = targetDestIds.length
        ? await this.prisma.deliveryDestination.findMany({
            where: { id: { in: targetDestIds }, isActive: true },
          })
        : [];

      if (destinations.length > 0) {
        const execution = await this.schedulerService.triggerAdHocDelivery(
          {
            title: `${release.project.name} ${release.version} Release Notes`,
            contentType: 'RELEASE_NOTES',
            subject: `[${release.environment}] ${release.project.name} ${release.version} — Release Notes`,
            body: note.markdownContent,
            projectId: release.projectId,
            destinationIds: destinations.map((d) => d.id),
            requireApproval: false,
          },
          userId,
        );

        const attemptsByDestId = new Map(
          execution.attempts.map((a) => [a.destinationId, a]),
        );

        for (const dest of destinations) {
          const attempt = attemptsByDestId.get(dest.id);
          const targetType: ReleasePublishTarget =
            dest.channelType === 'EMAIL'
              ? 'EMAIL'
              : dest.channelType === 'MICROSOFT_TEAMS'
                ? 'MICROSOFT_TEAMS'
                : 'DASHBOARD';
          const key = `${releaseId}:${note.id}:v${note.versionNumber}:${targetType}:${dest.id}`;
          const succeeded = attempt?.status === 'SENT';
          await this.upsertPublicationAndMark(
            {
              releaseId,
              noteId: note.id,
              noteVersion: note.versionNumber,
              targetType,
              targetName: dest.name,
              destinationId: dest.id,
              schedulerExecutionId: execution.id,
              idempotencyKey: key,
              publishedById: userId,
            },
            succeeded
              ? {
                  ok: true,
                  message: attempt?.providerResponse || 'Delivered to channel',
                }
              : {
                  ok: false,
                  error:
                    attempt?.errorMessage ||
                    `Delivery ended with status ${attempt?.status ?? 'FAILED'}`,
                },
          );
        }
      }
    }

    await this.recomputeReleasePublishStatus(releaseId, userId);
    return this.getReleaseById(releaseId);
  }

  async retryPublication(releaseId: string, publicationId: string, userId: string) {
    const pub = await this.prisma.projectReleasePublication.findFirst({
      where: { id: publicationId, releaseId },
      include: {
        release: {
          include: {
            project: { select: { id: true, name: true } },
            repository: true,
          },
        },
        note: true,
        destination: true,
      },
    });
    if (!pub) throw new NotFoundException('Publication record not found');
    if (pub.status === 'PUBLISHED') {
      throw new BadRequestException('Publication already succeeded.');
    }

    if (pub.targetType === 'GITHUB_RELEASE' && pub.release.repository && pub.note) {
      const ghResult = await this.githubService.publishReleaseToGitHub({
        userId,
        fullName: pub.release.repository.fullName,
        tagName:
          pub.release.targetTag ||
          (pub.release.version.startsWith('v')
            ? pub.release.version
            : `v${pub.release.version}`),
        name: `${pub.release.name} (${pub.release.version})`,
        body: pub.note.markdownContent,
        targetCommitish:
          pub.release.sourceBranch || pub.release.repository.defaultBranch,
        prerelease: pub.release.releaseType === 'BETA',
      });
      await this.prisma.projectReleasePublication.update({
        where: { id: pub.id },
        data: {
          attemptCount: { increment: 1 },
          status: ghResult.ok ? 'PUBLISHED' : 'FAILED',
          externalUrl: ghResult.ok ? ghResult.htmlUrl : pub.externalUrl,
          externalReleaseId: ghResult.ok ? ghResult.id : pub.externalReleaseId,
          providerResponse: ghResult.ok ? 'Published on retry' : null,
          errorMessage: ghResult.ok ? null : ghResult.error,
          publishedAt: ghResult.ok ? new Date() : null,
        },
      });
    } else if (pub.destination && pub.note) {
      const exec = await this.schedulerService.triggerAdHocDelivery(
        {
          title: `[Retry] ${pub.release.project.name} ${pub.release.version}`,
          contentType: 'RELEASE_NOTES',
          subject: `[${pub.release.environment}] ${pub.release.project.name} ${pub.release.version} — Release Notes`,
          body: pub.note.markdownContent,
          projectId: pub.release.projectId,
          destinationIds: [pub.destination.id],
          requireApproval: false,
        },
        userId,
      );
      const att = exec.attempts[0];
      const ok = att?.status === 'SENT';
      await this.prisma.projectReleasePublication.update({
        where: { id: pub.id },
        data: {
          attemptCount: { increment: 1 },
          schedulerExecutionId: exec.id,
          status: ok ? 'PUBLISHED' : 'FAILED',
          providerResponse: ok ? att.providerResponse : null,
          errorMessage: ok ? null : att?.errorMessage || 'Retry failed',
          publishedAt: ok ? new Date() : null,
        },
      });
    } else if (pub.targetType === 'INTERNAL_CHANGELOG') {
      await this.prisma.projectReleasePublication.update({
        where: { id: pub.id },
        data: {
          attemptCount: { increment: 1 },
          status: 'PUBLISHED',
          providerResponse: 'Published to changelog',
          errorMessage: null,
          publishedAt: new Date(),
        },
      });
    }

    await this.recomputeReleasePublishStatus(releaseId, userId);
    return this.getReleaseById(releaseId);
  }

  // ============================================================================
  // Changelog & Templates
  // ============================================================================

  async searchChangelog(filters: {
    query?: string;
    projectId?: string;
    environment?: string;
  }) {
    const q = filters.query?.trim();
    return this.prisma.projectRelease.findMany({
      where: {
        status: { in: ['PUBLISHED', 'PARTIALLY_PUBLISHED', 'APPROVED'] },
        ...(filters.projectId && filters.projectId !== 'ALL'
          ? { projectId: filters.projectId }
          : {}),
        ...(filters.environment && filters.environment !== 'ALL'
          ? { environment: filters.environment as ProjectReleaseEnvironment }
          : {}),
        ...(q
          ? {
              OR: [
                { version: { contains: q, mode: 'insensitive' } },
                { name: { contains: q, mode: 'insensitive' } },
                {
                  notes: {
                    some: {
                      OR: [
                        { title: { contains: q, mode: 'insensitive' } },
                        { markdownContent: { contains: q, mode: 'insensitive' } },
                      ],
                    },
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
      take: 40,
      include: {
        project: { select: { id: true, code: true, name: true } },
        notes: { orderBy: { updatedAt: 'desc' }, take: 1 },
        changes: { where: { isExcluded: false }, take: 10 },
      },
    });
  }

  async createTemplate(dto: CreateReleaseTemplateDto, userId: string) {
    let slug = slugify(dto.name);
    const existing = await this.prisma.releaseTemplate.findUnique({ where: { slug } });
    if (existing) slug = `${slug}-${Date.now().toString(36).slice(-4)}`;

    return this.prisma.releaseTemplate.create({
      data: {
        name: dto.name,
        slug,
        description: dto.description || null,
        releaseType: dto.releaseType ?? null,
        defaultAudience: dto.defaultAudience,
        categories: dto.categories,
        templateBody: dto.templateBody,
        requireApproval: dto.requireApproval,
        projectId: dto.projectId || null,
        createdById: userId,
      },
      include: { project: { select: { id: true, code: true, name: true } } },
    });
  }

  async updateTemplate(id: string, dto: UpdateReleaseTemplateDto) {
    const existing = await this.prisma.releaseTemplate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release template not found');

    return this.prisma.releaseTemplate.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.releaseType !== undefined ? { releaseType: dto.releaseType } : {}),
        ...(dto.defaultAudience !== undefined ? { defaultAudience: dto.defaultAudience } : {}),
        ...(dto.categories !== undefined ? { categories: dto.categories } : {}),
        ...(dto.templateBody !== undefined ? { templateBody: dto.templateBody } : {}),
        ...(dto.requireApproval !== undefined ? { requireApproval: dto.requireApproval } : {}),
        ...(dto.projectId !== undefined ? { projectId: dto.projectId || null } : {}),
      },
      include: { project: { select: { id: true, code: true, name: true } } },
    });
  }

  async deleteTemplate(id: string) {
    const existing = await this.prisma.releaseTemplate.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release template not found');
    await this.prisma.releaseTemplate.delete({ where: { id } });
    return { deleted: true, id };
  }

  // ============================================================================
  // Webhook-Only GitHub Auto-Release Configuration & Handler
  // ============================================================================

  async updateRepositoryAutomation(
    repoId: string,
    dto: RepoAutomationDto,
    userId: string,
  ) {
    const repo = await this.prisma.repositoryConnection.findUnique({ where: { id: repoId } });
    if (!repo) throw new NotFoundException('Repository not found');

    const branches =
      dto.autoReleaseBranches.length > 0
        ? dto.autoReleaseBranches
        : dto.autoReleaseOnPush
          ? [repo.defaultBranch]
          : [];

    let webhookId = repo.githubWebhookId;
    let webhookNotice: string | null = null;

    const renderUrl =
      process.env.RENDER_EXTERNAL_URL?.trim() ||
      process.env.BACKEND_URL?.trim();
    const publicBase =
      renderUrl && !renderUrl.includes('localhost') ? renderUrl.replace(/\/+$/, '') : null;

    if (dto.autoReleaseOnPush && publicBase && !webhookId) {
      const hookRes = await this.githubService.ensureGitHubWebhook({
        userId,
        fullName: repo.fullName,
        webhookUrl: `${publicBase}/api/releases/webhooks/github`,
        secret: this.configService.get<string>('integrations.githubWebhookSecret') || undefined,
      });
      if (hookRes.ok) {
        webhookId = hookRes.webhookId;
        webhookNotice = 'Live GitHub webhook registered on repository.';
      } else {
        webhookNotice = `Auto-release enabled. Add GitHub webhook manually (${publicBase}/api/releases/webhooks/github): ${hookRes.error}`;
      }
    } else if (dto.autoReleaseOnPush && !publicBase) {
      webhookNotice =
        'Webhook endpoint ready at POST /api/releases/webhooks/github (register your public backend URL in GitHub repo Webhooks).';
    } else if (!dto.autoReleaseOnPush && webhookId) {
      await this.githubService
        .removeGitHubWebhook({ userId, fullName: repo.fullName, webhookId })
        .catch(() => undefined);
      webhookId = null;
    }

    const updated = await this.prisma.repositoryConnection.update({
      where: { id: repoId },
      data: {
        autoReleaseOnPush: dto.autoReleaseOnPush,
        autoReleaseBranches: branches,
        ...(dto.autoPublishToGitHub !== undefined
          ? { autoPublishToGitHub: dto.autoPublishToGitHub }
          : {}),
        ...(dto.autoReleaseNotify !== undefined
          ? { autoReleaseNotify: dto.autoReleaseNotify }
          : {}),
        ...(dto.autoReleaseDestinationIds !== undefined
          ? { autoReleaseDestinationIds: dto.autoReleaseDestinationIds }
          : {}),
        githubWebhookId: webhookId,
      },
      select: {
        id: true,
        fullName: true,
        autoReleaseOnPush: true,
        autoReleaseBranches: true,
        autoPublishToGitHub: true,
        autoReleaseNotify: true,
        autoReleaseDestinationIds: true,
        githubWebhookId: true,
      },
    });

    return { ...updated, webhookNotice };
  }

  async handleGitHubWebhook(params: {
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
      include: { project: true },
    });
    if (!repo) {
      return { ignored: true, reason: `Repository ${fullName} not connected` };
    }
    if (!repo.autoReleaseOnPush) {
      return { ignored: true, reason: `Webhook auto-release disabled for ${fullName}` };
    }

    const watchedBranches =
      repo.autoReleaseBranches.length > 0 ? repo.autoReleaseBranches : [repo.defaultBranch];

    if (params.event === 'pull_request') {
      const action = typeof params.payload.action === 'string' ? params.payload.action : '';
      const pr = params.payload.pull_request as
        | {
            merged?: boolean;
            number?: number;
            title?: string;
            body?: string;
            html_url?: string;
            merge_commit_sha?: string;
            head?: { ref?: string };
            base?: { ref?: string };
            user?: { login?: string };
          }
        | undefined;

      if (action !== 'closed' || !pr?.merged) {
        return { ignored: true, reason: 'PR event ignored (not merged)' };
      }

      const branch = pr.base?.ref ?? repo.defaultBranch;
      if (!watchedBranches.includes(branch)) {
        return { ignored: true, reason: `Target branch ${branch} not watched` };
      }

      return this.runWebhookAutoRelease({
        repositoryId: repo.id,
        branch,
        afterSha: pr.merge_commit_sha ?? undefined,
        prNumber: pr.number,
        commits: [
          {
            sha: pr.merge_commit_sha ?? `pr-${pr.number ?? Date.now()}`,
            message: `Merged PR #${pr.number ?? ''} (${pr.head?.ref ?? 'branch'} -> ${branch}): ${pr.title ?? 'Pull Request'}${pr.body ? `\n${pr.body}` : ''}`,
            author: pr.user?.login ?? 'GitHub',
            url: pr.html_url ?? repo.url,
          },
        ],
      });
    }

    if (params.event === 'push') {
      if (params.payload.deleted === true) {
        return { ignored: true, reason: 'Branch/tag deletion ignored' };
      }
      const ref = typeof params.payload.ref === 'string' ? params.payload.ref : '';
      const isTag = ref.startsWith('refs/tags/');
      const branch = ref.replace(/^refs\/(heads|tags)\//, '');
      if (!isTag && !watchedBranches.includes(branch)) {
        return { ignored: true, reason: `Branch ${branch} not in watched branches` };
      }

      const rawCommits = Array.isArray(params.payload.commits)
        ? (params.payload.commits as Array<{
            id?: string;
            message?: string;
            url?: string;
            author?: { name?: string; username?: string };
          }>)
        : [];
      const beforeSha = typeof params.payload.before === 'string' ? params.payload.before : null;
      const afterSha = typeof params.payload.after === 'string' ? params.payload.after : '';
      const commits = rawCommits.map((c) => ({
        sha: (c.id ?? afterSha).slice(0, 12),
        message: c.message ?? 'Repository push',
        author: c.author?.username ?? c.author?.name ?? 'GitHub',
        url: c.url ?? repo.url,
      }));
      if (commits.length === 0) {
        return { ignored: true, reason: 'No commits in push payload' };
      }

      return this.runWebhookAutoRelease({
        repositoryId: repo.id,
        branch,
        beforeSha,
        afterSha,
        tagName: isTag ? branch : undefined,
        commits,
      });
    }

    return { ignored: true, reason: `Unsupported event ${params.event}` };
  }

  private async runWebhookAutoRelease(params: {
    repositoryId: string;
    branch: string;
    beforeSha?: string | null;
    afterSha?: string | null;
    tagName?: string;
    prNumber?: number;
    commits: Array<{ sha: string; message: string; author: string; url?: string }>;
  }) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: params.repositoryId },
      include: { project: true },
    });
    if (!repo) throw new NotFoundException('Repository not found');

    const headSha = (params.afterSha || params.commits[0]?.sha || Date.now().toString(36)).slice(
      0,
      7,
    );

    // Deduplicate GitHub sending both `pull_request` (merged) and `push` for the same merge commit SHA
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const existingRecent = await this.prisma.projectRelease.findFirst({
      where: {
        repositoryId: repo.id,
        commitRange: headSha,
        createdAt: { gte: tenMinutesAgo },
      },
      select: { id: true, version: true },
    });
    if (existingRecent) {
      return {
        ignored: true,
        reason: `Release ${existingRecent.version} already created for commit ${headSha}`,
        releaseId: existingRecent.id,
      };
    }

    const admin = await this.prisma.user.findFirst({
      where: { isActive: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!admin) {
      throw new BadRequestException('No active user available to attribute release.');
    }

    const environment = inferEnvironmentFromBranch(params.branch, Boolean(params.tagName));
    const version =
      params.tagName ||
      `v${new Date().toISOString().slice(0, 10).replace(/-/g, '.')}-${environment.slice(0, 3).toLowerCase()}-${headSha}`;

    const release = await this.prisma.projectRelease.create({
      data: {
        projectId: repo.projectId,
        repositoryId: repo.id,
        name: `${repo.repo} · ${params.tagName || params.branch} (${headSha})`,
        version,
        releaseType: params.tagName ? 'MINOR' : 'INTERNAL',
        environment,
        sourceBranch: params.branch,
        targetTag: params.tagName ?? version,
        commitRange: headSha,
        ownerId: admin.id,
        status: 'COLLECTING_CHANGES',
      },
    });

    const referencedTicketIds = new Set<number>();

    if (params.prNumber) {
      const prDetails = await this.githubService
        .getPullRequestWithCommits(admin.id, repo.fullName, params.prNumber)
        .catch(() => null);
      if (prDetails) {
        for (const tid of extractAzureTicketIds(`${prDetails.title} ${prDetails.body}`)) {
          referencedTicketIds.add(tid);
        }
        const prCategory = classifyChange(prDetails.title, prDetails.body, prDetails.labels);
        const commitBullets = prDetails.commits
          .map((c) => `- ${c.message.split('\n')[0]} (${c.sha.slice(0, 7)})`)
          .join('\n');
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: release.id,
            sourceType: 'GITHUB_PR',
            category: prCategory,
            aiSuggestedCategory: prCategory,
            visibility: inferVisibility(prCategory),
            title: `PR #${prDetails.number} (${prDetails.headBranch} -> ${prDetails.baseBranch}): ${prDetails.title}`.slice(
              0,
              195,
            ),
            description: `${prDetails.body || ''}${commitBullets ? `\n\nIncluded Commits:\n${commitBullets}` : ''}`.slice(
              0,
              1400,
            ),
            author: prDetails.author,
            externalRef: `#${prDetails.number}`,
            externalUrl: prDetails.htmlUrl,
            prNumber: prDetails.number,
          },
        });
        for (const c of prDetails.commits.slice(0, 20)) {
          const firstLine = c.message.split('\n')[0]?.trim() || c.sha.slice(0, 7);
          for (const tid of extractAzureTicketIds(c.message)) {
            referencedTicketIds.add(tid);
          }
          const cat = classifyChange(firstLine, c.message);
          await this.prisma.projectReleaseChange.create({
            data: {
              releaseId: release.id,
              sourceType: 'GITHUB_COMMIT',
              category: cat,
              aiSuggestedCategory: cat,
              visibility: inferVisibility(cat),
              title: firstLine.slice(0, 190),
              author: c.author,
              externalRef: c.sha.slice(0, 7),
              externalUrl: c.htmlUrl,
              commitSha: c.sha,
            },
          });
        }
      }
    } else {
      const enriched = await this.githubService
        .enrichPushWithPullRequests({
          userId: admin.id,
          fullName: repo.fullName,
          beforeSha: params.beforeSha,
          afterSha: params.afterSha,
          branch: params.branch,
          inlineCommits: params.commits,
        })
        .catch(() => ({
          commits: params.commits.map((c) => ({
            sha: c.sha,
            message: c.message,
            author: c.author,
            url: c.url ?? repo.url,
          })),
          pullRequests: [] as Array<{
            number: number;
            title: string;
            body: string;
            author: string;
            labels: string[];
            htmlUrl: string;
            headBranch: string;
            baseBranch: string;
            commits: Array<{ sha: string; message: string; author: string }>;
          }>,
        }));

      for (const pr of enriched.pullRequests) {
        for (const tid of extractAzureTicketIds(`${pr.title} ${pr.body}`)) {
          referencedTicketIds.add(tid);
        }
        const category = classifyChange(pr.title, pr.body, pr.labels);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: release.id,
            sourceType: 'GITHUB_PR',
            category,
            aiSuggestedCategory: category,
            visibility: inferVisibility(category),
            title: `PR #${pr.number} (${pr.headBranch} -> ${pr.baseBranch}): ${pr.title}`.slice(
              0,
              195,
            ),
            description: pr.body ? pr.body.slice(0, 1200) : null,
            author: pr.author,
            externalRef: `#${pr.number}`,
            externalUrl: pr.htmlUrl,
            prNumber: pr.number,
          },
        });
      }

      const commitsToInsert =
        enriched.commits.length > 0 ? enriched.commits : params.commits;
      for (const c of commitsToInsert.slice(0, 20)) {
        const firstLine = c.message.split('\n')[0]?.trim() || c.sha;
        for (const tid of extractAzureTicketIds(c.message)) {
          referencedTicketIds.add(tid);
        }
        const category = classifyChange(firstLine, c.message);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: release.id,
            sourceType: 'GITHUB_COMMIT',
            category,
            aiSuggestedCategory: category,
            visibility: inferVisibility(category),
            title: firstLine.slice(0, 190),
            author: c.author,
            externalRef: c.sha.slice(0, 7),
            externalUrl: c.url ?? repo.url,
            commitSha: c.sha,
          },
        });
      }
    }

    if (referencedTicketIds.size > 0) {
      const workItems = await this.prisma.azureWorkItem.findMany({
        where: {
          projectId: repo.projectId,
          externalId: { in: Array.from(referencedTicketIds) },
        },
      });
      for (const wi of workItems) {
        const category = classifyChange(wi.title, '', [], wi.workItemType);
        await this.prisma.projectReleaseChange.create({
          data: {
            releaseId: release.id,
            sourceType: 'AZURE_WORK_ITEM',
            category,
            aiSuggestedCategory: category,
            visibility: inferVisibility(category),
            title: wi.title,
            description: `Azure Boards ${wi.workItemType} · ${wi.state}`,
            author: wi.assignedTo,
            externalRef: `AB#${wi.externalId}`,
            externalUrl: wi.url,
            workItemId: wi.externalId,
          },
        });
      }
    }

    await this.generateNotes(
      release.id,
      {
        audience: 'INTERNAL',
        customInstructions: `Clearly note that these changes were pushed/merged into "${params.branch}" (${environment}).`,
      },
      admin.id,
    );

    const latestNote = await this.prisma.projectReleaseNote.findFirst({
      where: { releaseId: release.id },
      orderBy: { versionNumber: 'desc' },
      select: { title: true, summary: true },
    });

    const ruleResult = await this.schedulerService
      .triggerAutomationEvent(
        {
          eventType: params.prNumber ? 'PR_MERGED' : 'RELEASE_CREATED',
          projectId: repo.projectId,
          context: {
            ProjectName: repo.project.name,
            Repository: repo.fullName,
            branch: params.branch,
            Branch: params.branch,
            environment,
            Version: version,
            ReleaseTitle: latestNote?.title ?? release.name,
            ReleaseSummary: latestNote?.summary ?? '',
            status: 'succeeded',
          },
        },
        admin.id,
      )
      .catch(() => null);

    const ruleDispatchedDestIds = new Set<string>(
      (ruleResult?.executions ?? [])
        .flatMap((exec) => (exec.attempts ?? []).map((a) => a.destinationId))
        .filter((id): id is string => Boolean(id)),
    );

    const selectedDestIds = repo.autoReleaseDestinationIds ?? [];
    const shouldDirectNotify = repo.autoReleaseNotify && selectedDestIds.length > 0;
    const projectDestinations = shouldDirectNotify
      ? (
          await this.prisma.deliveryDestination.findMany({
            where: {
              isActive: true,
              projectId: repo.projectId,
              id: { in: selectedDestIds },
            },
          })
        ).filter((d) => !ruleDispatchedDestIds.has(d.id))
      : [];

    await this.publishRelease(
      release.id,
      {
        audience: 'INTERNAL',
        publishToChangelog: true,
        publishToGitHub: repo.autoPublishToGitHub,
        githubDraft: false,
        githubPrerelease: environment !== 'PRODUCTION',
        destinationIds: projectDestinations.map((d) => d.id),
        forceRepublish: false,
        timezone: 'Asia/Kolkata',
      },
      admin.id,
    );

    return this.getReleaseById(release.id);
  }

  // ============================================================================
  // Helpers
  // ============================================================================

  private async upsertPublicationAndMark(
    meta: {
      releaseId: string;
      noteId: string;
      noteVersion: number;
      targetType: ReleasePublishTarget;
      targetName: string;
      destinationId?: string;
      schedulerExecutionId?: string;
      idempotencyKey: string;
      publishedById: string;
    },
    result:
      | { ok: true; message: string; externalUrl?: string; externalReleaseId?: string }
      | { ok: false; error: string },
  ) {
    const status: ReleasePublicationStatus = result.ok ? 'PUBLISHED' : 'FAILED';
    await this.prisma.projectReleasePublication.upsert({
      where: { idempotencyKey: meta.idempotencyKey },
      update: {
        status,
        attemptCount: { increment: 1 },
        schedulerExecutionId: meta.schedulerExecutionId ?? null,
        externalUrl: result.ok ? result.externalUrl ?? null : null,
        externalReleaseId: result.ok ? result.externalReleaseId ?? null : null,
        providerResponse: result.ok ? result.message : null,
        errorMessage: result.ok ? null : result.error,
        publishedAt: result.ok ? new Date() : null,
        publishedById: meta.publishedById,
      },
      create: {
        releaseId: meta.releaseId,
        noteId: meta.noteId,
        noteVersion: meta.noteVersion,
        targetType: meta.targetType,
        targetName: meta.targetName,
        destinationId: meta.destinationId ?? null,
        schedulerExecutionId: meta.schedulerExecutionId ?? null,
        status,
        idempotencyKey: meta.idempotencyKey,
        attemptCount: 1,
        externalUrl: result.ok ? result.externalUrl ?? null : null,
        externalReleaseId: result.ok ? result.externalReleaseId ?? null : null,
        providerResponse: result.ok ? result.message : null,
        errorMessage: result.ok ? null : result.error,
        publishedAt: result.ok ? new Date() : null,
        publishedById: meta.publishedById,
      },
    });
  }

  private async recomputeReleasePublishStatus(releaseId: string, userId: string) {
    const pubs = await this.prisma.projectReleasePublication.findMany({
      where: { releaseId },
    });
    if (pubs.length === 0) return;

    const publishedCount = pubs.filter((p) => p.status === 'PUBLISHED').length;
    const failedCount = pubs.filter((p) => p.status === 'FAILED').length;

    let nextStatus: ProjectReleaseStatus = 'PUBLISHED';
    if (publishedCount > 0 && failedCount > 0) {
      nextStatus = 'PARTIALLY_PUBLISHED';
    } else if (publishedCount === 0 && failedCount > 0) {
      nextStatus = 'READY_TO_PUBLISH';
    }

    await this.prisma.projectRelease.update({
      where: { id: releaseId },
      data: {
        status: nextStatus,
        ...(publishedCount > 0 ? { publishedAt: new Date() } : {}),
      },
    });

    await this.logReleaseActivity(
      releaseId,
      'RELEASE_PUBLISHED',
      `Publishing completed (${publishedCount}/${pubs.length} destination(s) succeeded, status: ${nextStatus}).`,
      userId,
    );
  }

  private async callGroqForReleaseNotes(params: {
    groqKey: string;
    groqModel: string;
    releaseName: string;
    projectName: string;
    version: string;
    environment: string;
    audience: ReleaseNoteAudience;
    templateBody: string | null;
    customInstructions: string | null;
    changes: Array<{
      category: string;
      sourceType: string;
      ref: string;
      title: string;
      description: string;
      visibility: string;
    }>;
  }): Promise<{
    title: string;
    summary: string;
    markdownContent: string;
  }> {
    const audienceGuidance: Record<ReleaseNoteAudience, string> = {
      TECHNICAL:
        'Write for software developers: include technical accuracy, API/schema/CI details, and PR/commit references.',
      BUSINESS:
        'Write for product managers and stakeholders: focus on delivered capabilities and operational impact.',
      USER_FACING:
        'Write for end users: clear, concise, benefit-oriented notes without internal DB/infra details.',
      INTERNAL:
        'Write for internal engineering & QA teams: balanced overview of features, fixes, infra, and references.',
      EXECUTIVE:
        'Write a crisp executive summary highlighting key themes, business value, and risks.',
    };

    const systemPrompt = [
      'You are an Engineering Operations Release Notes Generator.',
      audienceGuidance[params.audience],
      'CRITICAL RULES:',
      '1. ONLY describe changes explicitly listed in the provided input changes. NEVER invent features, fixes, or ticket IDs.',
      '2. Return ONLY valid JSON with exact keys: { "title": string, "summary": string, "markdownContent": string }',
    ].join('\n');

    const userPrompt = [
      `Project: ${params.projectName}`,
      `Release: ${params.releaseName} (${params.version})`,
      `Environment: ${params.environment}`,
      `Audience: ${params.audience}`,
      params.customInstructions ? `Extra Instructions: ${params.customInstructions}` : '',
      params.templateBody ? `Template Structure Reference:\n${params.templateBody}` : '',
      '',
      'Collected Changes:',
      JSON.stringify(params.changes, null, 2),
    ]
      .filter(Boolean)
      .join('\n');

    const completion = await requestGroqChatCompletion({
      apiKey: params.groqKey,
      model: params.groqModel,
      temperature: 0.2,
      jsonMode: true,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    });

    if (!completion.ok) {
      throw new Error(completion.error);
    }

    return JSON.parse(completion.content);
  }

  private async logReleaseActivity(
    releaseId: string,
    action: string,
    summary: string,
    actorId?: string,
  ) {
    await this.prisma.releaseActivityLog.create({
      data: {
        releaseId,
        action,
        summary,
        actorId: actorId ?? null,
      },
    });
  }
}
