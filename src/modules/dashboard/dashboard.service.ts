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
      releases,
      docCount,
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
      this.prisma.release.findMany({
        orderBy: { sortOrder: 'asc' },
        include: {
          milestones: { select: { id: true, status: true } },
        },
      }),
      this.prisma.document.count(),
    ]);

    const activeRelease =
      releases.find((r) => r.status === 'IN_PROGRESS') ?? releases[0] ?? null;
    const allMilestones = releases.flatMap((r) => r.milestones);
    const completedMilestones = allMilestones.filter(
      (m) => m.status === 'COMPLETED',
    ).length;
    const roadmapProgress =
      allMilestones.length > 0
        ? Math.round((completedMilestones / allMilestones.length) * 100)
        : 0;

    return {
      stats: {
        projectsCount: projects.length,
        repoCount,
        runsCount: workflowRuns.length,
        workItemCount,
        docCount,
      },
      projects,
      workflowRuns,
      activeRelease,
      roadmapProgress,
      completedMilestones,
      totalMilestones: allMilestones.length,
    };
  }
}
