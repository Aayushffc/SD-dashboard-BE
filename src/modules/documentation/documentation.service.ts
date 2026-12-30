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

  async listProject(projectId: string) {
    const project = await this.prisma.project.findUnique({
      where: { id: projectId },
      select: { id: true },
    });
    if (!project) throw new NotFoundException('Project not found');

    const documents = await this.prisma.document.findMany({
      where: { projectId },
      orderBy: [{ updatedAt: 'desc' }],
      include: {
        project: { select: { id: true, code: true, name: true } },
        author: { select: { id: true, name: true } },
        repository: { select: { id: true, fullName: true, defaultBranch: true } },
        _count: { select: { revisions: true } },
      },
    });
    return { documents };
  }

  async listRevisions(documentId: string) {
    const doc = await this.prisma.document.findUnique({
      where: { id: documentId },
      select: {
        id: true,
        title: true,
        version: true,
        content: true,
        updatedAt: true,
        repositoryId: true,
        filePath: true,
        author: { select: { id: true, name: true } },
        revisions: {
          orderBy: { version: 'desc' },
          select: {
            id: true,
            version: true,
            content: true,
            summary: true,
            createdAt: true,
            editedBy: { select: { id: true, name: true } },
          },
        },
      },
    });
    if (!doc) {
      throw new NotFoundException('Document not found');
    }

    const revisions =
      doc.revisions.length > 0
        ? doc.revisions
        : [
            {
              id: `snapshot-${doc.id}`,
              version: doc.version,
              content: doc.content,
              summary: 'Current snapshot',
              createdAt: doc.updatedAt,
              editedBy: doc.author,
            },
          ];

    return {
      documentId: doc.id,
      title: doc.title,
      currentVersion: doc.version,
      repositoryId: doc.repositoryId,
      filePath: doc.filePath,
      revisions,
    };
  }

  async restoreRevision(userId: string, documentId: string, revisionId: string) {
    const [existing, targetRevision] = await Promise.all([
      this.prisma.document.findUnique({
        where: { id: documentId },
        select: { id: true, version: true },
      }),
      this.prisma.documentRevision.findFirst({
        where: { id: revisionId, documentId },
        select: { id: true, version: true, content: true },
      }),
    ]);

    if (!existing) {
      throw new NotFoundException('Document not found');
    }
    if (!targetRevision) {
      throw new NotFoundException('Document revision not found');
    }

    const nextVersion = existing.version + 1;

    return this.prisma.document.update({
      where: { id: documentId },
      data: {
        content: targetRevision.content,
        version: nextVersion,
        revisions: {
          create: {
            version: nextVersion,
            content: targetRevision.content,
            summary: `Restored from v${targetRevision.version}`,
            editedById: userId,
          },
        },
      },
      include: {
        project: { select: { id: true, code: true, name: true } },
        author: { select: { id: true, name: true } },
        repository: { select: { id: true, fullName: true, defaultBranch: true } },
        _count: { select: { revisions: true } },
      },
    });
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
        projectId: dto.projectId,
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
        projectId: dto.projectId,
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
