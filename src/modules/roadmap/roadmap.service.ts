import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type { MilestoneDto, MilestoneStatusPatchDto, ReleaseDto } from './dto/roadmap.dto.js';

@Injectable()
export class RoadmapService {
  constructor(private readonly prisma: PrismaService) {}

  async listWorkspace() {
    const [releases, allModules] = await Promise.all([
      this.prisma.release.findMany({
        orderBy: [{ sortOrder: 'asc' }, { targetDate: 'asc' }],
        include: {
          modules: {
            orderBy: { sortOrder: 'asc' },
            select: {
              id: true,
              code: true,
              name: true,
              shortDescription: true,
              purpose: true,
              status: true,
              priority: true,
              progress: true,
              dependenciesNote: true,
              owner: { select: { id: true, name: true } },
              submodules: {
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                select: {
                  id: true,
                  name: true,
                  description: true,
                  status: true,
                  priority: true,
                  progress: true,
                },
              },
              _count: {
                select: {
                  submodules: true,
                  requirements: true,
                  tasks: true,
                  decisions: true,
                },
              },
            },
          },
          milestones: {
            orderBy: [{ sortOrder: 'asc' }, { targetDate: 'asc' }],
            include: {
              _count: { select: { tasks: true } },
            },
          },
        },
      }),
      this.prisma.platformModule.findMany({
        orderBy: { sortOrder: 'asc' },
        select: {
          id: true,
          code: true,
          name: true,
          releaseId: true,
        },
      }),
    ]);

    return { releases, allModules };
  }

  async createRelease(userId: string, dto: ReleaseDto) {
    const count = await this.prisma.release.count();
    const created = await this.prisma.release.create({
      data: {
        code: dto.code.toUpperCase(),
        name: dto.name,
        description: dto.description,
        status: dto.status,
        targetDate: dto.targetDate ? new Date(dto.targetDate) : null,
        sortOrder: count + 1,
      },
    });

    if (dto.moduleIds.length > 0) {
      await this.prisma.platformModule.updateMany({
        where: { id: { in: dto.moduleIds } },
        data: { releaseId: created.id },
      });
    }

    await this.prisma.activityLog.create({
      data: {
        action: 'ROADMAP_UPDATED',
        entityType: 'Release',
        entityId: created.id,
        entityTitle: created.name,
        summary: `Created roadmap release ${created.code}: ${created.name}.`,
        actorId: userId,
      },
    });

    return created;
  }

  async updateRelease(userId: string, releaseId: string, dto: ReleaseDto) {
    const existing = await this.prisma.release.findUnique({
      where: { id: releaseId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Release not found');
    }

    const updated = await this.prisma.release.update({
      where: { id: releaseId },
      data: {
        code: dto.code.toUpperCase(),
        name: dto.name,
        description: dto.description,
        status: dto.status,
        targetDate: dto.targetDate ? new Date(dto.targetDate) : null,
      },
    });

    await this.prisma.platformModule.updateMany({
      where: { releaseId, id: { notIn: dto.moduleIds } },
      data: { releaseId: null },
    });
    if (dto.moduleIds.length > 0) {
      await this.prisma.platformModule.updateMany({
        where: { id: { in: dto.moduleIds } },
        data: { releaseId },
      });
    }

    await this.prisma.activityLog.create({
      data: {
        action: 'ROADMAP_UPDATED',
        entityType: 'Release',
        entityId: updated.id,
        entityTitle: updated.name,
        summary: `Updated release ${updated.code} (${updated.status}).`,
        actorId: userId,
      },
    });

    return updated;
  }

  async removeRelease(userId: string, releaseId: string) {
    const existing = await this.prisma.release.findUnique({
      where: { id: releaseId },
      select: { id: true, code: true, name: true },
    });
    if (!existing) {
      throw new NotFoundException('Release not found');
    }

    await this.prisma.release.delete({ where: { id: releaseId } });

    await this.prisma.activityLog.create({
      data: {
        action: 'ROADMAP_UPDATED',
        entityType: 'Release',
        entityId: existing.id,
        entityTitle: existing.name,
        summary: `Deleted release ${existing.code}.`,
        actorId: userId,
      },
    });

    return { deleted: true };
  }

  async createMilestone(userId: string, dto: MilestoneDto) {
    const count = await this.prisma.milestone.count({
      where: { releaseId: dto.releaseId },
    });

    const created = await this.prisma.milestone.create({
      data: {
        releaseId: dto.releaseId,
        title: dto.title,
        description: dto.description || null,
        status: dto.status,
        targetDate: dto.targetDate ? new Date(dto.targetDate) : null,
        completedAt: dto.status === 'COMPLETED' ? new Date() : null,
        sortOrder: count + 1,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: created.status === 'COMPLETED' ? 'MILESTONE_COMPLETED' : 'ROADMAP_UPDATED',
        entityType: 'Milestone',
        entityId: created.id,
        entityTitle: created.title,
        summary: `Added milestone "${created.title}".`,
        actorId: userId,
      },
    });

    return created;
  }

  async updateMilestone(userId: string, milestoneId: string, dto: MilestoneDto) {
    const existing = await this.prisma.milestone.findUnique({
      where: { id: milestoneId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Milestone not found');
    }

    const updated = await this.prisma.milestone.update({
      where: { id: milestoneId },
      data: {
        releaseId: dto.releaseId,
        title: dto.title,
        description: dto.description || null,
        status: dto.status,
        targetDate: dto.targetDate ? new Date(dto.targetDate) : null,
        completedAt: dto.status === 'COMPLETED' ? new Date() : null,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: updated.status === 'COMPLETED' ? 'MILESTONE_COMPLETED' : 'ROADMAP_UPDATED',
        entityType: 'Milestone',
        entityId: updated.id,
        entityTitle: updated.title,
        summary: `Updated milestone "${updated.title}" (${updated.status}).`,
        actorId: userId,
      },
    });

    return updated;
  }

  async updateMilestoneStatus(
    userId: string,
    milestoneId: string,
    dto: MilestoneStatusPatchDto,
  ) {
    const existing = await this.prisma.milestone.findUnique({
      where: { id: milestoneId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Milestone not found');
    }

    const updated = await this.prisma.milestone.update({
      where: { id: milestoneId },
      data: {
        status: dto.status,
        completedAt: dto.status === 'COMPLETED' ? new Date() : null,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: dto.status === 'COMPLETED' ? 'MILESTONE_COMPLETED' : 'ROADMAP_UPDATED',
        entityType: 'Milestone',
        entityId: updated.id,
        entityTitle: updated.title,
        summary: `Milestone "${updated.title}" marked ${dto.status}.`,
        actorId: userId,
      },
    });

    return updated;
  }

  async removeMilestone(userId: string, milestoneId: string) {
    const existing = await this.prisma.milestone.findUnique({
      where: { id: milestoneId },
      select: { id: true, title: true },
    });
    if (!existing) {
      throw new NotFoundException('Milestone not found');
    }

    await this.prisma.milestone.delete({ where: { id: milestoneId } });

    await this.prisma.activityLog.create({
      data: {
        action: 'ROADMAP_UPDATED',
        entityType: 'Milestone',
        entityId: existing.id,
        entityTitle: existing.title,
        summary: `Deleted milestone "${existing.title}".`,
        actorId: userId,
      },
    });

    return { deleted: true };
  }
}
