import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getOverview() {
    const [
      projects,
      repoCount,
      workflowRuns,
      workItemCount,
      docCount,
      recentProjectReleases,
    ] = await Promise.all([
      this.prisma.project.findMany({
        take: 6,
        orderBy: { updatedAt: 'desc' },
        include: {
          azureConnection: {
            select: { organization: true, azureProject: true, workItemCount: true },
          },
          _count: {
            select: { repositories: true, azureWorkItems: true },
          },
        },
      }),
      this.prisma.repositoryConnection.count(),
      this.prisma.gitHubWorkflowRun.findMany({
        take: 6,
        orderBy: [{ startedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          repository: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.azureWorkItem.count(),
      this.prisma.document.count(),
      this.prisma.projectRelease.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          name: true,
          version: true,
          environment: true,
          status: true,
          deploymentStatus: true,
          qaSignOffStatus: true,
          publishedAt: true,
          createdAt: true,
          project: { select: { code: true, name: true } },
        },
      }),
    ]);

    return {
      stats: {
        projectsCount: projects.length,
        repoCount,
        runsCount: workflowRuns.length,
        workItemCount,
        docCount,
        projectReleasesCount: recentProjectReleases.length,
      },
      projects,
      workflowRuns,
      recentProjectReleases,
    };
  }

  async getActivityLogs() {
    const activities = await this.prisma.activityLog.findMany({
      take: 60,
      orderBy: { createdAt: 'desc' },
      include: {
        actor: { select: { id: true, name: true, email: true } },
      },
    });
    return { activities };
  }
}
