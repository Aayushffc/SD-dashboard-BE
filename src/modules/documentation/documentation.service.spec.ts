import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DocumentationService } from './documentation.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('DocumentationService', () => {
  let service: DocumentationService;

  const mockPrisma = {
    document: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    documentRevision: {
      findFirst: vi.fn(),
    },
    platformModule: {
      findMany: vi.fn(),
    },
    project: {
      findMany: vi.fn(),
    },
  };

  const mockConfigService = {
    get: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DocumentationService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<DocumentationService>(DocumentationService);
  });

  it('creates a document with generated slug and initial version 1 revision', async () => {
    mockPrisma.document.create.mockResolvedValue({ id: 'd1', title: 'Architecture Guide', version: 1 });

    const result = await service.create('u1', {
      title: 'Architecture Guide',
      category: 'ARCHITECTURE',
      content: 'Details',
    } as never);

    expect(mockPrisma.document.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'Architecture Guide',
          authorId: 'u1',
          revisions: {
            create: expect.objectContaining({
              version: 1,
              editedById: 'u1',
            }),
          },
        }),
      }),
    );
    expect(result).toEqual({ id: 'd1', title: 'Architecture Guide', version: 1 });
  });

  it('throws NotFoundException when updating a missing document', async () => {
    mockPrisma.document.findUnique.mockResolvedValue(null);

    await expect(
      service.update('u1', 'missing', { title: 'Updated', content: 'Body' } as never),
    ).rejects.toThrow(NotFoundException);
  });

  it('increments version and appends a revision when updating an existing document', async () => {
    mockPrisma.document.findUnique.mockResolvedValue({ id: 'd1', version: 2 });
    mockPrisma.document.update.mockResolvedValue({ id: 'd1', version: 3 });

    const result = await service.update('u1', 'd1', {
      title: 'Architecture Guide v3',
      category: 'ARCHITECTURE',
      content: 'Updated body',
    } as never);

    expect(mockPrisma.document.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'd1' },
        data: expect.objectContaining({
          version: 3,
          revisions: {
            create: expect.objectContaining({
              version: 3,
              editedById: 'u1',
            }),
          },
        }),
      }),
    );
    expect(result.version).toBe(3);
  });

  it('throws NotFoundException on remove when document does not exist, and deletes when present', async () => {
    mockPrisma.document.findUnique.mockResolvedValueOnce(null);
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);

    mockPrisma.document.findUnique.mockResolvedValueOnce({ id: 'd1' });
    mockPrisma.document.delete.mockResolvedValue({ id: 'd1' });
    await expect(service.remove('d1')).resolves.toEqual({ deleted: true });
  });

  it('lists revisions and restores a previous version cleanly', async () => {
    mockPrisma.document.findUnique.mockResolvedValueOnce({
      id: 'd1',
      title: 'Guide',
      version: 2,
      content: 'v2 text',
      updatedAt: new Date(),
      repositoryId: null,
      filePath: null,
      author: { id: 'u1', name: 'Admin' },
      revisions: [
        { id: 'r2', version: 2, content: 'v2 text', summary: 'Revision v2', createdAt: new Date(), editedBy: { id: 'u1', name: 'Admin' } },
        { id: 'r1', version: 1, content: 'v1 text', summary: 'Initial version', createdAt: new Date(), editedBy: { id: 'u1', name: 'Admin' } },
      ],
    });

    const listed = await service.listRevisions('d1');
    expect(listed.currentVersion).toBe(2);
    expect(listed.revisions).toHaveLength(2);

    mockPrisma.document.findUnique.mockResolvedValueOnce({ id: 'd1', version: 2 });
    mockPrisma.documentRevision.findFirst.mockResolvedValueOnce({ id: 'r1', version: 1, content: 'v1 text' });
    mockPrisma.document.update.mockResolvedValueOnce({ id: 'd1', version: 3, content: 'v1 text' });

    const restored = await service.restoreRevision('u1', 'd1', 'r1');
    expect(restored.version).toBe(3);
    expect(mockPrisma.document.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'd1' },
        data: expect.objectContaining({
          content: 'v1 text',
          version: 3,
          revisions: {
            create: expect.objectContaining({
              version: 3,
              summary: 'Restored from v1',
              editedById: 'u1',
            }),
          },
        }),
      }),
    );
  });
});
