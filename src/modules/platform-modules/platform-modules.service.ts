import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type {
  FunctionalitiesListDto,
  ModuleDecisionDto,
  ModuleDto,
  ModuleQuickFieldsDto,
  ModuleRequirementDto,
  ModuleTaskDto,
  ModuleTechnicalDto,
  SubmoduleDto,
} from './dto/module.dto.js';

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

@Injectable()
export class PlatformModulesService {
  constructor(private readonly prisma: PrismaService) {}

  async listRequirements() {
    const priorityToNumber: Record<string, number> = {
      CRITICAL: 1,
      HIGH: 2,
      MEDIUM: 3,
      LOW: 4,
    };
    const rows = await this.prisma.requirement.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        code: true,
        title: true,
        description: true,
        type: true,
        priority: true,
        acceptanceCriteria: true,
        module: { select: { id: true, name: true } },
      },
    });
    return rows.map((row) => ({
      ...row,
      priorityLabel: row.priority,
      priority: priorityToNumber[row.priority] ?? 3,
    }));
  }

  async listWorkspace() {
    const [modules, users, releases] = await Promise.all([
      this.prisma.platformModule.findMany({
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
        include: {
          owner: { select: { id: true, name: true, designation: true } },
          release: { select: { id: true, code: true, name: true } },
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
      }),
      this.prisma.user.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, roleAssignments: { include: { role: { select: { id: true, name: true } } } } },
      }),
      this.prisma.release.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { id: true, code: true, name: true },
      }),
    ]);

    return { modules, users, releases };
  }

  async getDetail(idOrSlug: string) {
    const [mod, users, releases] = await Promise.all([
      this.prisma.platformModule.findFirst({
        where: {
          OR: [{ id: idOrSlug }, { slug: idOrSlug }],
        },
        include: {
          owner: {
            select: { id: true, name: true, email: true, designation: true },
          },
          release: {
            select: { id: true, code: true, name: true, status: true },
          },
          submodules: {
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            include: {
              _count: { select: { tasks: true, requirements: true } },
            },
          },
          requirements: {
            orderBy: { createdAt: 'desc' },
            include: {
              owner: { select: { id: true, name: true } },
              _count: { select: { tasks: true } },
            },
          },
          tasks: {
            orderBy: { createdAt: 'desc' },
            include: {
              assignee: { select: { id: true, name: true } },
              submodule: { select: { id: true, name: true } },
            },
          },
          decisions: {
            orderBy: { decisionDate: 'desc' },
            include: {
              owner: { select: { id: true, name: true } },
            },
          },
          activities: {
            take: 25,
            orderBy: { createdAt: 'desc' },
            include: {
              actor: { select: { id: true, name: true } },
            },
          },
        },
      }),
      this.prisma.user.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, roleAssignments: { include: { role: { select: { id: true, name: true } } } } },
      }),
      this.prisma.release.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { id: true, code: true, name: true },
      }),
    ]);

    if (!mod) {
      throw new NotFoundException(`Module ${idOrSlug} not found`);
    }

    return { module: mod, users, releases };
  }

  async create(userId: string, dto: ModuleDto) {
    const baseSlug = slugify(dto.name) || slugify(dto.code);
    const existingSlug = await this.prisma.platformModule.findUnique({
      where: { slug: baseSlug },
    });
    const slug = existingSlug
      ? `${baseSlug}-${Date.now().toString().slice(-4)}`
      : baseSlug;
    const count = await this.prisma.platformModule.count();

    const created = await this.prisma.platformModule.create({
      data: {
        code: dto.code.toUpperCase(),
        slug,
        name: dto.name,
        shortDescription: dto.shortDescription,
        description: dto.description,
        purpose: dto.purpose,
        objectives: dto.objectives || null,
        status: dto.status,
        priority: dto.priority,
        progress: dto.progress,
        ownerId: dto.ownerId || null,
        releaseId: dto.releaseId || null,
        sortOrder: count + 1,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'MODULE_CREATED',
        entityType: 'PlatformModule',
        entityId: created.id,
        entityTitle: `${created.code}: ${created.name}`,
        summary: `Created platform module ${created.name}.`,
        moduleId: created.id,
        actorId: userId,
      },
    });

    return created;
  }

  async update(userId: string, moduleId: string, dto: ModuleDto) {
    await this.ensureModule(moduleId);
    const updated = await this.prisma.platformModule.update({
      where: { id: moduleId },
      data: {
        code: dto.code.toUpperCase(),
        name: dto.name,
        shortDescription: dto.shortDescription,
        description: dto.description,
        purpose: dto.purpose,
        objectives: dto.objectives || null,
        status: dto.status,
        priority: dto.priority,
        progress: dto.progress,
        ownerId: dto.ownerId || null,
        releaseId: dto.releaseId || null,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'MODULE_UPDATED',
        entityType: 'PlatformModule',
        entityId: updated.id,
        entityTitle: `${updated.code}: ${updated.name}`,
        summary: `Updated module details (${updated.status}, ${updated.progress}%).`,
        moduleId: updated.id,
        actorId: userId,
      },
    });

    return updated;
  }

  async updateQuickFields(
    userId: string,
    moduleId: string,
    dto: ModuleQuickFieldsDto,
  ) {
    await this.ensureModule(moduleId);
    const updated = await this.prisma.platformModule.update({
      where: { id: moduleId },
      data: {
        ...(dto.status ? { status: dto.status } : {}),
        ...(dto.priority ? { priority: dto.priority } : {}),
        ...(typeof dto.progress === 'number' ? { progress: dto.progress } : {}),
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'MODULE_UPDATED',
        entityType: 'PlatformModule',
        entityId: updated.id,
        entityTitle: `${updated.code}: ${updated.name}`,
        summary: `Updated module ${updated.name} (${updated.status}, ${updated.priority}).`,
        moduleId: updated.id,
        actorId: userId,
      },
    });

    return updated;
  }

  async updateTechnical(
    userId: string,
    moduleId: string,
    dto: ModuleTechnicalDto,
  ) {
    await this.ensureModule(moduleId);
    const updated = await this.prisma.platformModule.update({
      where: { id: moduleId },
      data: {
        architectureNotes: dto.architectureNotes || null,
        technicalConsiderations: dto.technicalConsiderations || null,
        dependenciesNote: dto.dependenciesNote || null,
        integrationRequirements: dto.integrationRequirements || null,
        implementationNotes: dto.implementationNotes || null,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'MODULE_UPDATED',
        entityType: 'PlatformModule',
        entityId: updated.id,
        entityTitle: `${updated.code}: ${updated.name}`,
        summary: `Updated technical specifications for ${updated.name}.`,
        moduleId: updated.id,
        actorId: userId,
      },
    });

    return updated;
  }

  async updateFunctionalities(
    userId: string,
    moduleId: string,
    dto: FunctionalitiesListDto,
  ) {
    await this.ensureModule(moduleId);
    const updated = await this.prisma.platformModule.update({
      where: { id: moduleId },
      data: { functionalities: dto.items },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'MODULE_UPDATED',
        entityType: 'PlatformModule',
        entityId: updated.id,
        entityTitle: `${updated.code}: ${updated.name}`,
        summary: `Updated planned functionalities (${dto.items.length} items) for ${updated.name}.`,
        moduleId: updated.id,
        actorId: userId,
      },
    });

    return updated;
  }

  async remove(userId: string, moduleId: string) {
    const existing = await this.ensureModule(moduleId);
    await this.prisma.platformModule.delete({ where: { id: moduleId } });

    await this.prisma.activityLog.create({
      data: {
        action: 'MODULE_UPDATED',
        entityType: 'PlatformModule',
        entityId: existing.id,
        entityTitle: `${existing.code}: ${existing.name}`,
        summary: `Deleted module ${existing.name}.`,
        actorId: userId,
      },
    });

    return { deleted: true };
  }

  async createSubmodule(userId: string, moduleId: string, dto: SubmoduleDto) {
    await this.ensureModule(moduleId);
    const count = await this.prisma.submodule.count({ where: { moduleId } });
    const created = await this.prisma.submodule.create({
      data: {
        moduleId,
        name: dto.name,
        description: dto.description,
        status: dto.status,
        priority: dto.priority,
        progress: dto.progress,
        sortOrder: count + 1,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'SUBMODULE_CREATED',
        entityType: 'Submodule',
        entityId: created.id,
        entityTitle: created.name,
        summary: `Added submodule "${created.name}".`,
        moduleId,
        actorId: userId,
      },
    });

    return created;
  }

  async updateSubmodule(
    userId: string,
    moduleId: string,
    submoduleId: string,
    dto: SubmoduleDto,
  ) {
    await this.ensureModule(moduleId);
    const updated = await this.prisma.submodule.update({
      where: { id: submoduleId },
      data: dto,
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'SUBMODULE_UPDATED',
        entityType: 'Submodule',
        entityId: updated.id,
        entityTitle: updated.name,
        summary: `Updated submodule "${updated.name}" (${updated.status}, ${updated.progress}%).`,
        moduleId,
        actorId: userId,
      },
    });

    return updated;
  }

  async removeSubmodule(userId: string, moduleId: string, submoduleId: string) {
    await this.ensureModule(moduleId);
    const existing = await this.prisma.submodule.findUnique({
      where: { id: submoduleId },
      select: { id: true, name: true },
    });
    if (!existing) {
      throw new NotFoundException('Submodule not found');
    }

    await this.prisma.submodule.delete({ where: { id: submoduleId } });

    await this.prisma.activityLog.create({
      data: {
        action: 'SUBMODULE_DELETED',
        entityType: 'Submodule',
        entityId: existing.id,
        entityTitle: existing.name,
        summary: `Removed submodule "${existing.name}".`,
        moduleId,
        actorId: userId,
      },
    });

    return { deleted: true };
  }

  async createScopedRequirement(
    userId: string,
    moduleId: string,
    dto: ModuleRequirementDto,
  ) {
    await this.ensureModule(moduleId);
    const code = `REQ-${Date.now().toString().slice(-5)}`;
    const created = await this.prisma.requirement.create({
      data: {
        code,
        title: dto.title,
        description: dto.description,
        type: dto.type,
        priority: dto.priority,
        status: 'PROPOSED',
        moduleId,
        acceptanceCriteria: dto.acceptanceCriteria || null,
        ownerId: userId,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'REQUIREMENT_CREATED',
        entityType: 'Requirement',
        entityId: created.id,
        entityTitle: `${created.code}: ${created.title}`,
        summary: `Created requirement "${created.title}".`,
        moduleId,
        actorId: userId,
      },
    });

    return created;
  }

  async createScopedTask(userId: string, moduleId: string, dto: ModuleTaskDto) {
    await this.ensureModule(moduleId);
    const code = `TASK-${Date.now().toString().slice(-5)}`;
    const created = await this.prisma.task.create({
      data: {
        code,
        title: dto.title,
        description: dto.description || null,
        priority: dto.priority,
        status: dto.status,
        moduleId,
        assigneeId: dto.assigneeId || userId,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: created.status === 'COMPLETED' ? 'TASK_COMPLETED' : 'TASK_CREATED',
        entityType: 'Task',
        entityId: created.id,
        entityTitle: `${created.code}: ${created.title}`,
        summary: `Created task "${created.title}" (${created.status}).`,
        moduleId,
        actorId: userId,
      },
    });

    return created;
  }

  async createScopedDecision(
    userId: string,
    moduleId: string,
    dto: ModuleDecisionDto,
  ) {
    await this.ensureModule(moduleId);
    const code = `DEC-${Date.now().toString().slice(-5)}`;
    const created = await this.prisma.decision.create({
      data: {
        code,
        title: dto.title,
        topic: dto.topic,
        description: dto.description,
        proposedSolution: dto.proposedSolution || null,
        status: dto.status,
        moduleId,
        ownerId: userId,
      },
    });

    await this.prisma.activityLog.create({
      data: {
        action: 'DECISION_RECORDED',
        entityType: 'Decision',
        entityId: created.id,
        entityTitle: `${created.code}: ${created.title}`,
        summary: `Recorded decision "${created.title}" (${created.status}).`,
        moduleId,
        actorId: userId,
      },
    });

    return created;
  }

  private async ensureModule(id: string) {
    const mod = await this.prisma.platformModule.findUnique({
      where: { id },
      select: { id: true, code: true, name: true },
    });
    if (!mod) {
      throw new NotFoundException(`Module ${id} not found`);
    }
    return mod;
  }
}
