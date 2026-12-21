import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type { ProjectDto } from './dto/project.dto.js';

@Injectable()
export class ProjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async listWorkspace() {
    const [projects, users, unassignedRepos] = await Promise.all([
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
          _count: { select: { azureWorkItems: true, documents: true } },
        },
      }),
      this.prisma.user.findMany({
        where: { isActive: true },
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      }),
      this.prisma.repositoryConnection.findMany({
        where: { projectId: null },
        orderBy: { fullName: 'asc' },
        select: { id: true, fullName: true },
      }),
    ]);

    return { projects, users, unassignedRepos };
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

  async remove(id: string) {
    const existing = await this.prisma.project.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException(`Project ${id} not found`);
    }

    await this.prisma.project.delete({ where: { id } });
    return { deleted: true };
  }
}
