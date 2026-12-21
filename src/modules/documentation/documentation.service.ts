import { Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../database/prisma.service.js';
import type { DocDto } from './dto/documentation.dto.js';

@Injectable()
export class DocumentationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
  ) {}

  async listWorkspace() {
    const [documents, projects, modules] = await Promise.all([
      this.prisma.document.findMany({
        orderBy: [{ updatedAt: 'desc' }],
        include: {
          project: { select: { id: true, code: true, name: true } },
          module: { select: { id: true, code: true, name: true } },
          author: { select: { id: true, name: true } },
        },
      }),
      this.prisma.project.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, code: true, name: true },
      }),
      this.prisma.platformModule.findMany({
        orderBy: { sortOrder: 'asc' },
        select: { id: true, code: true, name: true },
      }),
    ]);

    return { documents, projects, modules };
  }

  async getAiContext() {
    const [projects, reposWithReadme, docsCount, workItemsCount] =
      await Promise.all([
        this.prisma.project.findMany({
          orderBy: { name: 'asc' },
          include: {
            _count: {
              select: { repositories: true, azureWorkItems: true, documents: true },
            },
          },
        }),
        this.prisma.repositoryConnection.count({
          where: { readmeContent: { not: null } },
        }),
        this.prisma.document.count(),
        this.prisma.azureWorkItem.count(),
      ]);

    return {
      projects,
      reposWithReadme,
      docsCount,
      workItemsCount,
      aiConfigured: Boolean(
        this.configService.get<string>('integrations.groqApiKey') ||
          this.configService.get<string>('integrations.openAiApiKey') ||
          this.configService.get<string>('integrations.awsBedrockModelId'),
      ),
    };
  }

  async create(userId: string, dto: DocDto) {
    const slug = `${dto.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)}-${Date.now().toString().slice(-4)}`;

    return this.prisma.document.create({
      data: {
        title: dto.title,
        slug,
        category: dto.category,
        content: dto.content,
        projectId: dto.projectId || null,
        moduleId: dto.moduleId || null,
        authorId: userId,
        revisions: {
          create: {
            version: 1,
            content: dto.content,
            summary: 'Initial version',
            editedById: userId,
          },
        },
      },
    });
  }

  async update(userId: string, documentId: string, dto: DocDto) {
    const existing = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { version: true },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }

    const nextVersion = existing.version + 1;

    return this.prisma.document.update({
      where: { id: documentId },
      data: {
        title: dto.title,
        category: dto.category,
        content: dto.content,
        projectId: dto.projectId || null,
        moduleId: dto.moduleId || null,
        version: nextVersion,
        revisions: {
          create: {
            version: nextVersion,
            content: dto.content,
            summary: `Revision v${nextVersion}`,
            editedById: userId,
          },
        },
      },
    });
  }

  async remove(documentId: string) {
    const existing = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundException('Document not found');
    }

    await this.prisma.document.delete({ where: { id: documentId } });
    return { deleted: true };
  }
}
