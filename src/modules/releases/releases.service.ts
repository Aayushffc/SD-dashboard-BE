import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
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
  CreateReleaseDto,
  CreateReleaseTemplateDto,
  GenerateNotesDto,
  PublishReleaseDto,
  RepoAutomationDto,
  RewriteNoteDto,
  SimulatePushReleaseDto,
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

@Injectable()
export class ReleasesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly githubService: GithubService,
    private readonly schedulerService: SchedulerService,
  ) {}

  async getWorkspace(filters?: {
    projectId?: string;
    status?: string;
    environment?: string;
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

    const [releases, templates, projects, repositories, destinations, recentPublications] =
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
            autoReleaseOnPush: true,
            autoReleaseBranches: true,
          },
        }),
        this.prisma.deliveryDestination.findMany({
          where: { isActive: true },
          orderBy: [{ channelType: 'asc' }, { name: 'asc' }],
          include: {
            project: { select: { id: true, code: true, name: true } },
          },
        }),
        this.prisma.projectReleasePublication.findMany({
          orderBy: { createdAt: 'desc' },
          take: 15,
          include: {
            release: {
              select: {
                id: true,
                name: true,
                version: true,
                project: { select: { code: true, name: true } },
              },
            },
          },
        }),
      ]);

    const allCounts = {
      total: releases.length,
      drafts: releases.filter(
        (r) => r.status === 'DRAFT' || r.status === 'COLLECTING_CHANGES' || r.status === 'NOTES_GENERATED',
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
      stats: allCounts,
      groqConfigured,
      releases,
      templates,
      projects,
      repositories,
      destinations,
      recentPublications,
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
          orderBy: [{ isExcluded: 'asc' }, { category: 'asc' }, { createdAt: 'desc' }],
        },
        notes: {
          orderBy: { updatedAt: 'desc' },
          include: {
            template: { select: { id: true, name: true } },
            editedBy: { select: { id: true, name: true } },
            versions: {
              orderBy: { versionNumber: 'desc' },
              take: 15,
              include: {
                createdBy: { select: { id: true, name: true } },
              },
            },
          },
        },
        approvals: {
          orderBy: { createdAt: 'desc' },
          include: {
            reviewer: { select: { id: true, name: true, role: true } },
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
          take: 30,
          include: {
            actor: { select: { id: true, name: true } },
          },
        },
      },
    });

    if (!release) {
      throw new NotFoundException('Release not found');
    }

    const warnings = await this.computeCompletenessWarnings(release.id);
    return { ...release, completenessWarnings: warnings };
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
          forceRefresh: true,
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

    if (
      dto.deploymentStatus &&
      (dto.deploymentStatus === 'DEPLOYED' || dto.deploymentStatus === 'FAILED')
    ) {
      const proj = await this.prisma.project.findUnique({
        where: { id: updated.projectId },
        select: { name: true },
      });
      await this.schedulerService
        .triggerAutomationEvent(
          {
            eventType:
              dto.deploymentStatus === 'DEPLOYED'
                ? 'DEPLOYMENT_SUCCEEDED'
                : 'DEPLOYMENT_FAILED',
            projectId: updated.projectId,
            context: {
              ProjectName: proj?.name ?? 'Project',
              version: updated.version,
              environment: updated.environment,
              branch: updated.sourceBranch ?? 'main',
              status: dto.deploymentStatus.toLowerCase(),
            },
          },
          userId,
        )
        .catch(() => undefined);
    }

    return this.getReleaseById(id);
  }

  async deleteRelease(id: string) {
    const existing = await this.prisma.projectRelease.findUnique({ where: { id } });
    if (!existing) throw new NotFoundException('Release not found');
    await this.prisma.projectRelease.delete({ where: { id } });
    return { deleted: true, id };
  }

  // ============================================================================
  // Change Collection Engine (GitHub + Azure Boards + Manual)
  // ============================================================================

  async collectChanges(id: string, dto: CollectChangesDto, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id },
      include: {
        repository: true,
        changes: true,
      },
    });
    if (!release) throw new NotFoundException('Release not found');

    if (release.isChangesLocked && !dto.forceRefresh) {
      throw new BadRequestException(
        'Changes snapshot is locked because this release was approved. Pass forceRefresh=true to re-collect (this will invalidate prior approval).',
      );
    }

    if (release.isChangesLocked && dto.forceRefresh) {
      await this.prisma.projectReleaseNote.updateMany({
        where: { releaseId: id },
        data: { isApproved: false, approvedVersion: null },
      });
      await this.prisma.projectRelease.update({
        where: { id },
        data: { isChangesLocked: false, status: 'COLLECTING_CHANGES' },
      });
    } else {
      await this.prisma.projectRelease.update({
        where: { id },
        data: { status: 'COLLECTING_CHANGES' },
      });
    }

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

    // 1. GitHub Collection (live API + synced DB PRs)
    if (dto.includeGitHub && release.repository) {
      const baseRef = dto.baseRef ?? release.previousVersion;
      const headRef = dto.headRef ?? release.targetTag ?? release.sourceBranch;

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

      // Add standalone commits not clearly covered by PR titles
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

      // Also include synced DB PRs if GitHub API returned nothing
      if (ghData.pullRequests.length === 0) {
        const dbPrs = await this.prisma.gitHubPullRequest.findMany({
          where: { repositoryId: release.repository.id, state: 'closed' },
          orderBy: { updatedAt: 'desc' },
          take: 25,
        });
        for (const pr of dbPrs) {
          if (existingPrNumbers.has(pr.prNumber)) continue;
          existingPrNumbers.add(pr.prNumber);
          const suggested = classifyChange(pr.title);
          await this.prisma.projectReleaseChange.create({
            data: {
              releaseId: id,
              sourceType: 'GITHUB_PR',
              category: suggested,
              aiSuggestedCategory: suggested,
              visibility: inferVisibility(suggested),
              title: pr.title,
              author: pr.author,
              externalRef: `#${pr.prNumber}`,
              externalUrl: pr.htmlUrl,
              prNumber: pr.prNumber,
            },
          });
          addedCount += 1;
        }
      }
    }

    // 2. Azure DevOps Work Items Collection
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
        take: 30,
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
            rawMetadata: { state: wi.state, workItemType: wi.workItemType, priority: wi.priority },
          },
        });
        addedCount += 1;
      }
    }

    const warnings = await this.computeCompletenessWarnings(id);
    await this.prisma.projectRelease.update({
      where: { id },
      data: {
        changesSnapshotAt: new Date(),
        status: release.status === 'DRAFT' ? 'COLLECTING_CHANGES' : release.status,
        completenessWarnings: warnings as Prisma.InputJsonValue,
      },
    });

    await this.logReleaseActivity(
      id,
      'CHANGES_COLLECTED',
      `Collected ${addedCount} new change(s) from GitHub & Azure Boards.`,
      userId,
    );

    return this.getReleaseById(id);
  }

  async addManualChange(releaseId: string, dto: AddManualChangeDto, userId: string) {
    const release = await this.prisma.projectRelease.findUnique({ where: { id: releaseId } });
    if (!release) throw new NotFoundException('Release not found');

    const change = await this.prisma.projectReleaseChange.create({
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
      `Added manual ${dto.category} entry: ${dto.title}`,
      userId,
    );

    return change;
  }

  async updateChange(releaseId: string, changeId: string, dto: UpdateChangeDto) {
    const existing = await this.prisma.projectReleaseChange.findFirst({
      where: { id: changeId, releaseId },
    });
    if (!existing) throw new NotFoundException('Release change not found');

    return this.prisma.projectReleaseChange.update({
      where: { id: changeId },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
        ...(dto.isExcluded !== undefined ? { isExcluded: dto.isExcluded } : {}),
      },
    });
  }

  async deleteChange(releaseId: string, changeId: string) {
    const existing = await this.prisma.projectReleaseChange.findFirst({
      where: { id: changeId, releaseId },
    });
    if (!existing) throw new NotFoundException('Release change not found');
    await this.prisma.projectReleaseChange.delete({ where: { id: changeId } });
    return { deleted: true, id: changeId };
  }

  // ============================================================================
  // AI Release Notes Generation & Versioned Editor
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
        'No eligible changes found for this audience. Collect changes or add manual entries first.',
      );
    }

    const template = dto.templateId
      ? await this.prisma.releaseTemplate.findUnique({ where: { id: dto.templateId } })
      : await this.prisma.releaseTemplate.findFirst({
          where: {
            OR: [
              { defaultAudience: dto.audience },
              { releaseType: release.releaseType },
              { isSystem: true },
            ],
          },
          orderBy: { isSystem: 'asc' },
        });

    const groqKey = this.configService.get<string>('integrations.groqApiKey')?.trim();
    const groqModel =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';

    let generatedTitle = `${release.project.name} ${release.version}`;
    let generatedSummary = `Release ${release.version} (${release.environment}) includes ${eligibleChanges.length} documented change(s).`;
    let generatedMarkdown = '';
    let generatedSections: Array<{
      category: string;
      entries: Array<{ text: string; refs: string[] }>;
    }> = [];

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
        generatedSections = aiPayload.sections ?? [];
      } catch {
        // Fall through to deterministic generator cleanly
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
        const entries: Array<{ text: string; refs: string[] }> = [];
        for (const item of items) {
          const refLabel = item.externalRef ? ` (${item.externalRef})` : '';
          sectionBlocks.push(`- ${item.title}${refLabel}`);
          entries.push({
            text: item.title,
            refs: item.externalRef ? [item.externalRef] : [],
          });
        }
        generatedSections.push({ category: CATEGORY_LABELS[cat], entries });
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
        sectionsJson: generatedSections as Prisma.InputJsonValue,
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
        sectionsJson: generatedSections as Prisma.InputJsonValue,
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
        sectionsJson: generatedSections as Prisma.InputJsonValue,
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
        changeSummary: dto.changeSummary || 'Manual edit in Release Notes Editor',
        createdById: userId,
      },
    });

    if (existing.isApproved) {
      await this.prisma.projectRelease.update({
        where: { id: releaseId },
        data: { status: 'UNDER_REVIEW', isChangesLocked: false },
      });
    }

    await this.logReleaseActivity(
      releaseId,
      'NOTE_EDITED',
      `Saved ${updated.audience} note revision v${nextVersion}${existing.isApproved ? ' (approval reset — re-approval required)' : ''}.`,
      userId,
    );

    return this.getReleaseById(releaseId);
  }

  async restoreNoteVersion(
    releaseId: string,
    noteId: string,
    versionId: string,
    userId: string,
  ) {
    const version = await this.prisma.projectReleaseNoteVersion.findFirst({
      where: { id: versionId, noteId },
    });
    if (!version) throw new NotFoundException('Note version not found');

    return this.updateNote(
      releaseId,
      noteId,
      {
        title: version.title,
        summary: version.summary,
        markdownContent: version.markdownContent,
        changeSummary: `Restored from v${version.versionNumber}`,
      },
      userId,
    );
  }

  async rewriteNoteWithAi(
    releaseId: string,
    noteId: string,
    dto: RewriteNoteDto,
    userId: string,
  ) {
    const note = await this.prisma.projectReleaseNote.findFirst({
      where: { id: noteId, releaseId },
    });
    if (!note) throw new NotFoundException('Release note not found');

    const groqKey = this.configService.get<string>('integrations.groqApiKey')?.trim();
    const groqModel =
      this.configService.get<string>('integrations.groqModel')?.trim() ||
      'openai/gpt-oss-120b';
    if (!groqKey) {
      throw new BadRequestException('GROQ_API_KEY is not configured on the backend.');
    }

    const modeInstructions: Record<RewriteNoteDto['mode'], string> = {
      make_technical:
        'Rewrite for software engineers with precise technical terminology while preserving all factual references.',
      make_user_friendly:
        'Rewrite in clear, customer-friendly language focusing on user benefits without internal implementation jargon.',
      shorten: 'Make the release notes tighter and more concise while keeping key facts.',
      expand: 'Elaborate clearly on impact and context for each entry without inventing facts.',
      executive_summary:
        'Convert into a crisp executive leadership summary emphasizing business value, risks, and outcomes.',
    };

    const targetContent = dto.selectedText?.trim() || note.markdownContent;

    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: groqModel,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              'You edit release notes faithfully. Never invent features, tickets, or metrics. Return ONLY the rewritten Markdown.',
          },
          {
            role: 'user',
            content: `${modeInstructions[dto.mode]}\n\n---\n${targetContent}`,
          },
        ],
      }),
    });

    if (!res.ok) {
      throw new BadRequestException(`Groq AI rewrite failed (${res.status})`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rewritten = json.choices?.[0]?.message?.content?.trim();
    if (!rewritten) {
      throw new BadRequestException('AI returned empty content.');
    }

    const updatedMarkdown = dto.selectedText?.trim()
      ? note.markdownContent.replace(dto.selectedText.trim(), rewritten)
      : rewritten;

    return this.updateNote(
      releaseId,
      noteId,
      {
        markdownContent: updatedMarkdown,
        changeSummary: `AI rewrite (${dto.mode})`,
      },
      userId,
    );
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
      throw new BadRequestException('Generate or write release notes before submitting for review.');
    }

    const warnings = await this.computeCompletenessWarnings(releaseId);
    await this.prisma.projectRelease.update({
      where: { id: releaseId },
      data: {
        status: 'UNDER_REVIEW',
        completenessWarnings: warnings as Prisma.InputJsonValue,
      },
    });

    await this.prisma.projectReleaseApproval.create({
      data: {
        releaseId,
        noteId: release.notes[0].id,
        noteVersion: release.notes[0].versionNumber,
        decision: 'PENDING',
        comment: 'Submitted for team & manager review.',
      },
    });

    await this.logReleaseActivity(
      releaseId,
      'SUBMITTED_FOR_REVIEW',
      'Submitted release notes for review & approval.',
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
        data: {
          isApproved: true,
          approvedVersion: targetNote.versionNumber,
        },
      });
      await this.prisma.projectRelease.update({
        where: { id: releaseId },
        data: {
          status: 'APPROVED',
          isChangesLocked: true,
        },
      });
      await this.logReleaseActivity(
        releaseId,
        'RELEASE_APPROVED',
        `Approved ${targetNote.audience} release notes (v${targetNote.versionNumber}). Changes snapshot locked.`,
        userId,
      );
    } else {
      await this.prisma.projectReleaseNote.update({
        where: { id: targetNote.id },
        data: { isApproved: false, approvedVersion: null },
      });
      await this.prisma.projectRelease.update({
        where: { id: releaseId },
        data: {
          status: 'NOTES_GENERATED',
          isChangesLocked: false,
        },
      });
      await this.logReleaseActivity(
        releaseId,
        `RELEASE_${dto.decision}`,
        `${dto.decision.replace(/_/g, ' ')}: ${dto.comment || 'Review feedback logged.'}`,
        userId,
      );
    }

    return this.getReleaseById(releaseId);
  }

  // ============================================================================
  // Multi-Destination Publishing (GitHub + Shared Scheduler Engine + Changelog)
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
      throw new BadRequestException('Generate or create release notes before publishing.');
    }

    if (
      !dto.publishToChangelog &&
      !dto.publishToGitHub &&
      dto.destinationIds.length === 0
    ) {
      throw new BadRequestException(
        'Select at least one publishing destination (Changelog, GitHub Release, or Email/Teams).',
      );
    }

    // 1. Scheduled future publication (delegated to SchedulerService)
    if (dto.scheduledFor && dto.destinationIds.length > 0) {
      await this.schedulerService.createSchedule(
        {
          title: `Release Announcement: ${release.project.name} ${release.version}`,
          contentType: 'RELEASE_NOTES',
          subject: `[${release.environment}] ${release.project.name} ${release.version} Released`,
          body: note.markdownContent,
          projectId: release.projectId,
          destinationIds: dto.destinationIds,
          frequency: 'ONCE',
          status: 'ACTIVE',
          timezone: dto.timezone,
          runAt: dto.scheduledFor,
          weekdays: [],
          requireApproval: !note.isApproved,
          sendNow: false,
        },
        userId,
      );
    }

    // 2. Internal Changelog Publication
    if (dto.publishToChangelog) {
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
        {
          ok: true,
          message: 'Published to searchable Engineering Changelog.',
        },
      );
    }

    // 3. GitHub Release Adapter
    if (dto.publishToGitHub) {
      if (!release.repository) {
        const key = `${releaseId}:${note.id}:v${note.versionNumber}:GITHUB_RELEASE`;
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
        const key = `${releaseId}:${note.id}:v${note.versionNumber}:GITHUB_RELEASE`;
        const ghResult = await this.githubService.publishReleaseToGitHub({
          userId,
          fullName: release.repository.fullName,
          tagName: release.targetTag || (release.version.startsWith('v') ? release.version : `v${release.version}`),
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

    // 4. Shared Delivery Engine (Email, Microsoft Teams, Dashboard)
    if (!dto.scheduledFor && dto.destinationIds.length > 0) {
      const destinations = await this.prisma.deliveryDestination.findMany({
        where: { id: { in: dto.destinationIds }, isActive: true },
      });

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
                  message: attempt?.providerResponse || 'Dispatched via Scheduler engine',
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
  // Comparison & Searchable Changelog
  // ============================================================================

  async compareReleases(baseId: string, targetId: string) {
    const [base, target] = await Promise.all([
      this.prisma.projectRelease.findUnique({
        where: { id: baseId },
        include: {
          project: { select: { name: true, code: true } },
          changes: { where: { isExcluded: false } },
        },
      }),
      this.prisma.projectRelease.findUnique({
        where: { id: targetId },
        include: {
          project: { select: { name: true, code: true } },
          changes: { where: { isExcluded: false } },
        },
      }),
    ]);

    if (!base || !target) throw new NotFoundException('One or both releases not found');

    const keyFor = (c: { sourceType: string; externalRef: string | null; title: string }) =>
      `${c.sourceType}:${c.externalRef || c.title.toLowerCase()}`;

    const baseKeys = new Set(base.changes.map(keyFor));
    const targetKeys = new Set(target.changes.map(keyFor));

    const added = target.changes.filter((c) => !baseKeys.has(keyFor(c)));
    const removed = base.changes.filter((c) => !targetKeys.has(keyFor(c)));
    const shared = target.changes.filter((c) => baseKeys.has(keyFor(c)));

    const categorySummary: Record<string, number> = {};
    for (const c of added) {
      const label = CATEGORY_LABELS[c.category];
      categorySummary[label] = (categorySummary[label] ?? 0) + 1;
    }

    return {
      base: {
        id: base.id,
        name: base.name,
        version: base.version,
        environment: base.environment,
        project: base.project,
        changeCount: base.changes.length,
      },
      target: {
        id: target.id,
        name: target.name,
        version: target.version,
        environment: target.environment,
        project: target.project,
        changeCount: target.changes.length,
      },
      summary: {
        addedCount: added.length,
        removedCount: removed.length,
        sharedCount: shared.length,
        byCategory: categorySummary,
      },
      added,
      removed,
    };
  }

  async searchChangelog(filters: {
    query?: string;
    projectId?: string;
    environment?: string;
  }) {
    const q = filters.query?.trim();
    const releases = await this.prisma.projectRelease.findMany({
      where: {
        status: { in: ['PUBLISHED', 'PARTIALLY_PUBLISHED', 'APPROVED'] },
        ...(filters.projectId && filters.projectId !== 'ALL'
          ? { projectId: filters.projectId }
          : {}),
        ...(filters.environment && filters.environment !== 'ALL'
          ? { environment: filters.environment as never }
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
                {
                  changes: {
                    some: {
                      OR: [
                        { title: { contains: q, mode: 'insensitive' } },
                        { externalRef: { contains: q, mode: 'insensitive' } },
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
        notes: {
          orderBy: { updatedAt: 'desc' },
          take: 1,
        },
        changes: {
          where: { isExcluded: false },
          take: 12,
        },
      },
    });

    return releases;
  }

  // ============================================================================
  // Release Templates CRUD
  // ============================================================================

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
  // GitHub Push / Merge Auto-Release & Chat Delivery
  // ============================================================================

  async updateRepositoryAutomation(repoId: string, dto: RepoAutomationDto) {
    const repo = await this.prisma.repositoryConnection.findUnique({ where: { id: repoId } });
    if (!repo) throw new NotFoundException('Repository not found');
    return this.prisma.repositoryConnection.update({
      where: { id: repoId },
      data: {
        autoReleaseOnPush: dto.autoReleaseOnPush,
        autoReleaseBranches: dto.autoReleaseBranches,
      },
      select: {
        id: true,
        fullName: true,
        autoReleaseOnPush: true,
        autoReleaseBranches: true,
      },
    });
  }

  async simulatePushAutoRelease(dto: SimulatePushReleaseDto, userId: string) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: dto.repositoryId },
      include: { project: true },
    });
    if (!repo) throw new NotFoundException('Repository not found');
    const shortSha = (dto.commitSha?.trim() || Date.now().toString(36)).slice(0, 7);
    return this.runPushAutoRelease({
      repositoryId: repo.id,
      branch: dto.branch,
      commits: [
        {
          sha: dto.commitSha?.trim() || shortSha,
          message: dto.commitMessage,
          author: dto.author?.trim() || 'Engineering Team',
          url: repo.url,
        },
      ],
      actorId: userId,
    });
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
      return { ignored: true, reason: `Auto-release on push disabled for ${fullName}` };
    }

    if (params.event === 'push') {
      const ref = typeof params.payload.ref === 'string' ? params.payload.ref : '';
      const isTag = ref.startsWith('refs/tags/');
      const branch = ref.replace(/^refs\/(heads|tags)\//, '');
      if (
        !isTag &&
        repo.autoReleaseBranches.length > 0 &&
        !repo.autoReleaseBranches.includes(branch)
      ) {
        return { ignored: true, reason: `Branch ${branch} not in autoReleaseBranches` };
      }

      const rawCommits = Array.isArray(params.payload.commits)
        ? (params.payload.commits as Array<{
            id?: string;
            message?: string;
            url?: string;
            author?: { name?: string; username?: string };
          }>)
        : [];
      const afterSha = typeof params.payload.after === 'string' ? params.payload.after : '';
      const commits = rawCommits.map((c) => ({
        sha: (c.id ?? afterSha).slice(0, 12),
        message: c.message ?? 'Repository push',
        author: c.author?.username ?? c.author?.name ?? 'GitHub',
        url: c.url ?? repo.url,
      }));
      if (commits.length === 0) {
        return { ignored: true, reason: 'No commits in push event' };
      }

      return this.runPushAutoRelease({
        repositoryId: repo.id,
        branch,
        tagName: isTag ? branch : undefined,
        commits,
      });
    }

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
            base?: { ref?: string };
            user?: { login?: string };
          }
        | undefined;
      if (action !== 'closed' || !pr?.merged) {
        return { ignored: true, reason: 'PR not merged' };
      }
      const branch = pr.base?.ref ?? repo.defaultBranch;
      return this.runPushAutoRelease({
        repositoryId: repo.id,
        branch,
        commits: [
          {
            sha: pr.merge_commit_sha ?? `pr-${pr.number ?? Date.now()}`,
            message: `PR #${pr.number ?? ''}: ${pr.title ?? 'Merged Pull Request'}${pr.body ? `\n${pr.body}` : ''}`,
            author: pr.user?.login ?? 'GitHub',
            url: pr.html_url ?? repo.url,
            prNumber: pr.number,
          },
        ],
      });
    }

    return { ignored: true, reason: `Unsupported event ${params.event}` };
  }

  private async runPushAutoRelease(params: {
    repositoryId: string;
    branch: string;
    tagName?: string;
    commits: Array<{
      sha: string;
      message: string;
      author: string;
      url?: string;
      prNumber?: number;
    }>;
    actorId?: string;
  }) {
    const repo = await this.prisma.repositoryConnection.findUnique({
      where: { id: params.repositoryId },
      include: { project: true },
    });
    if (!repo) throw new NotFoundException('Repository not found');

    let projectId = repo.projectId;
    if (!projectId) {
      const fallbackProj = await this.prisma.project.findFirst({ orderBy: { createdAt: 'asc' } });
      if (!fallbackProj) {
        throw new BadRequestException('Link this repository to a Project before auto-releasing.');
      }
      projectId = fallbackProj.id;
    }

    let actorId = params.actorId;
    if (!actorId) {
      const admin = await this.prisma.user.findFirst({
        where: { isActive: true },
        orderBy: { createdAt: 'asc' },
      });
      actorId = admin?.id;
    }
    if (!actorId) {
      throw new BadRequestException('No active user available to attribute release.');
    }

    const lowerBranch = params.branch.toLowerCase();
    const environment: ProjectReleaseEnvironment = params.tagName
      ? 'PRODUCTION'
      : lowerBranch === 'main' || lowerBranch === 'master' || lowerBranch.includes('prod')
        ? 'PRODUCTION'
        : lowerBranch.includes('stag')
          ? 'STAGING'
          : 'DEVELOPMENT';

    const headSha = (params.commits[0]?.sha || Date.now().toString(36)).slice(0, 7);
    const version =
      params.tagName ||
      `${environment.slice(0, 3).toLowerCase()}-${new Date().toISOString().slice(0, 10)}-${headSha}`;

    const release = await this.prisma.projectRelease.create({
      data: {
        projectId,
        repositoryId: repo.id,
        name: `${repo.repo} (${params.tagName || params.branch})`,
        version,
        releaseType: params.tagName ? 'MINOR' : 'INTERNAL',
        environment,
        sourceBranch: params.branch,
        targetTag: params.tagName ?? null,
        ownerId: actorId,
        status: 'COLLECTING_CHANGES',
      },
    });

    for (const c of params.commits) {
      const firstLine = c.message.split('\n')[0]?.trim() || c.sha;
      const category = classifyChange(firstLine, c.message);
      await this.prisma.projectReleaseChange.create({
        data: {
          releaseId: release.id,
          sourceType: c.prNumber ? 'GITHUB_PR' : 'GITHUB_COMMIT',
          category,
          aiSuggestedCategory: category,
          visibility: inferVisibility(category),
          title: firstLine.slice(0, 190),
          description: c.message.length > firstLine.length ? c.message.slice(0, 900) : null,
          author: c.author,
          externalRef: c.prNumber ? `#${c.prNumber}` : c.sha.slice(0, 7),
          externalUrl: c.url ?? repo.url,
          commitSha: c.sha,
          prNumber: c.prNumber ?? null,
        },
      });
    }

    await this.generateNotes(
      release.id,
      { audience: 'INTERNAL' },
      actorId,
    );

    const projectDestinations = await this.prisma.deliveryDestination.findMany({
      where: {
        isActive: true,
        OR: [
          { projectId },
          { channelType: 'MICROSOFT_TEAMS', projectId: null },
        ],
      },
    });

    if (projectDestinations.length > 0) {
      await this.publishRelease(
        release.id,
        {
          audience: 'INTERNAL',
          publishToChangelog: true,
          publishToGitHub: false,
          githubDraft: false,
          githubPrerelease: false,
          destinationIds: projectDestinations.map((d) => d.id),
          timezone: 'Asia/Kolkata',
        },
        actorId,
      );
    }

    await this.schedulerService
      .triggerAutomationEvent(
        {
          eventType: 'RELEASE_CREATED',
          projectId,
          context: {
            ProjectName: repo.project?.name ?? repo.repo,
            version,
            branch: params.branch,
            environment,
            summary: `${params.commits.length} commit(s) pushed by ${params.commits[0]?.author ?? 'GitHub'}`,
          },
        },
        actorId,
      )
      .catch(() => undefined);

    return this.getReleaseById(release.id);
  }

  // ============================================================================
  // Helpers
  // ============================================================================

  private async computeCompletenessWarnings(releaseId: string) {
    const release = await this.prisma.projectRelease.findUnique({
      where: { id: releaseId },
      include: { changes: true, notes: true },
    });
    if (!release) return [];

    const warnings: Array<{ severity: 'warning' | 'blocker'; message: string }> = [];
    const activeChanges = release.changes.filter((c) => !c.isExcluded);

    if (activeChanges.length === 0) {
      warnings.push({
        severity: 'blocker',
        message: 'No changes collected or added yet for this release.',
      });
    }
    const missingDesc = activeChanges.filter((c) => !c.description?.trim()).length;
    if (missingDesc > 0) {
      warnings.push({
        severity: 'warning',
        message: `${missingDesc} change(s) have no detailed description.`,
      });
    }
    const breakingCount = activeChanges.filter(
      (c) => c.category === 'BREAKING_CHANGES',
    ).length;
    if (breakingCount > 0 && release.notes.length === 0) {
      warnings.push({
        severity: 'warning',
        message: `${breakingCount} breaking change(s) detected — review release notes carefully.`,
      });
    }
    if (release.deploymentStatus === 'NOT_DEPLOYED' && release.environment === 'PRODUCTION') {
      warnings.push({
        severity: 'warning',
        message: 'Release deployment status is still NOT_DEPLOYED.',
      });
    }
    return warnings;
  }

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
    sections: Array<{ category: string; entries: Array<{ text: string; refs: string[] }> }>;
  }> {
    const audienceGuidance: Record<ReleaseNoteAudience, string> = {
      TECHNICAL:
        'Write for software developers and engineers: include technical accuracy, API/schema/CI details, and source references.',
      BUSINESS:
        'Write for product managers and business stakeholders: focus on delivered capabilities, workflows, and operational impact.',
      USER_FACING:
        'Write for end users/customers: clear, concise, benefit-oriented notes. NEVER expose internal URLs, IAM/DB internals, or ticket codes unless customer-relevant.',
      INTERNAL:
        'Write for internal engineering & QA teams: balanced overview of features, fixes, infra, and source references.',
      EXECUTIVE:
        'Write a crisp executive summary highlighting key themes, business value, and risk areas.',
    };

    const systemPrompt = [
      'You are an Engineering Operations Release Notes Generator.',
      audienceGuidance[params.audience],
      'CRITICAL RULES:',
      '1. ONLY describe changes explicitly listed in the provided input changes. NEVER invent features, bug fixes, or ticket IDs.',
      '2. Preserve source references (#PR, AB#ID, SHA) accurately inside sections[].entries[].refs.',
      '3. Return ONLY valid JSON with exact keys:',
      '{ "title": string, "summary": string, "markdownContent": string, "sections": [{ "category": string, "entries": [{ "text": string, "refs": string[] }] }] }',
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

    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: params.groqModel,
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      throw new Error(`Groq HTTP ${res.status}`);
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = json.choices?.[0]?.message?.content ?? '';
    return JSON.parse(raw);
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
