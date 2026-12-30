import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { GithubService } from '../github/github.service.js';
import type { ProjectDto } from './dto/project.dto.js';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional()
    private readonly githubService?: GithubService,
  ) {}

  async listWorkspace() {
    const [projects, users] = await Promise.all([
      this.prisma.project.findMany({
        orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
        include: {
          owner: { select: { id: true, name: true } },
          repositories: {
            orderBy: { fullName: 'asc' },
            include: {
              _count: { select: { workflowRuns: true, pullRequests: true } },
            },
          },
          azureConnection: true,
          destinations: {
            orderBy: [{ channelType: 'asc' }, { name: 'asc' }],
            select: { id: true, name: true, channelType: true, isActive: true },
          },
          _count: {
            select: {
              azureWorkItems: true,
              documents: true,
              destinations: true,
              projectReleases: true,
            },
          },
        },
      }),
      this.prisma.user.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
    ]);

    return { projects, users };
  }

  async getProjectById(id: string) {
    const [project, users] = await Promise.all([
      this.prisma.project.findUnique({
        where: { id },
        include: {
          owner: { select: { id: true, name: true, email: true } },
          repositories: {
            orderBy: { fullName: 'asc' },
            include: {
              workflowRuns: {
                take: 20,
                orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
              },
              pullRequests: {
                take: 25,
                orderBy: [{ prNumber: 'desc' }],
              },
              _count: {
                select: {
                  workflowRuns: true,
                  pullRequests: true,
                  releases: true,
                  indexedFiles: true,
                  codeSymbols: true,
                  docSections: true,
                  embeddingChunks: true,
                  branches: true,
                  tags: true,
                  issues: true,
                },
              },
            },
          },
          azureConnection: true,
          azureWorkItems: {
            orderBy: [{ externalId: 'desc' }],
          },
          destinations: {
            orderBy: [{ channelType: 'asc' }, { name: 'asc' }],
          },
          projectReleases: {
            take: 30,
            orderBy: { createdAt: 'desc' },
            include: {
              repository: { select: { id: true, fullName: true, defaultBranch: true } },
              notes: {
                select: {
                  id: true,
                  audience: true,
                  title: true,
                  summary: true,
                  markdownContent: true,
                  isApproved: true,
                },
              },
              publications: {
                orderBy: { createdAt: 'desc' },
                select: {
                  id: true,
                  targetType: true,
                  targetName: true,
                  status: true,
                  externalUrl: true,
                  publishedAt: true,
                },
              },
            },
          },
          documents: {
            orderBy: { updatedAt: 'desc' },
            select: {
              id: true,
              title: true,
              slug: true,
              category: true,
              content: true,
              version: true,
              updatedAt: true,
              projectId: true,
              repositoryId: true,
              filePath: true,
              branch: true,
              project: { select: { id: true, code: true, name: true } },
              author: { select: { id: true, name: true } },
              repository: { select: { id: true, fullName: true, defaultBranch: true } },
              _count: { select: { revisions: true } },
            },
          },
        },
      }),
      this.prisma.user.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
    ]);

    if (!project) {
      throw new NotFoundException(`Project ${id} not found`);
    }

    return { project, users };
  }

  async create(userId: string, dto: ProjectDto) {
    const code = dto.code.toUpperCase();
    const existing = await this.prisma.project.findUnique({
      where: { code },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`Project code ${code} already exists`);
    }

    return this.prisma.project.create({
      data: {
        code,
        name: dto.name,
        description: dto.description || null,
        status: dto.status,
        techStack: dto.techStack || null,
        ownerId: dto.ownerId || userId,
      },
    });
  }

  async update(id: string, dto: ProjectDto) {
    const existing = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`Project ${id} not found`);
    }

    return this.prisma.project.update({
      where: { id },
      data: {
        code: dto.code.toUpperCase(),
        name: dto.name,
        description: dto.description || null,
        status: dto.status,
        techStack: dto.techStack || null,
        ownerId: dto.ownerId || null,
      },
    });
  }

  async remove(id: string, actingUserId?: string) {
    const existing = await this.prisma.project.findUnique({
      where: { id },
      select: {
        id: true,
        ownerId: true,
        repositories: {
          where: { githubWebhookId: { not: null } },
          select: { id: true, fullName: true, githubWebhookId: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException(`Project ${id} not found`);
    }

    const webhookRepos = (existing.repositories ?? []).filter(
      (r): r is { id: string; fullName: string; githubWebhookId: string } =>
        Boolean(r.githubWebhookId),
    );
    const webhookUserId = actingUserId || existing.ownerId || '';
    if (this.githubService && webhookUserId && webhookRepos.length > 0) {
      await Promise.all(
        webhookRepos.map((repo) =>
          this.githubService!
            .removeGitHubWebhook({
              userId: webhookUserId,
              fullName: repo.fullName,
              webhookId: repo.githubWebhookId,
            })
            .catch(() => undefined),
        ),
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.activityLog.deleteMany({
        where: { entityType: 'PROJECT', entityId: id },
      });
      await tx.project.delete({ where: { id } });
    });

    return { deleted: true };
  }
}
