import { Test, type TestingModule } from '@nestjs/testing';
import { PrismaService } from '../../database/prisma.service.js';
import { PermissionsService } from './permissions.service.js';

describe('PermissionsService', () => {
  let service: PermissionsService;

  const mockPrisma = {
    userRoleAssignment: {
      findMany: vi.fn(),
    },
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PermissionsService,
        { provide: PrismaService, useValue: mockPrisma },
      ],
    }).compile();

    service = module.get<PermissionsService>(PermissionsService);
  });

  it('unions and dedupes permission keys across active roles', async () => {
    mockPrisma.userRoleAssignment.findMany.mockResolvedValue([
      { role: { permissions: [{ permission: { key: 'workspace:read' } }, { permission: { key: 'release:write' } }] } },
      { role: { permissions: [{ permission: { key: 'release:write' } }, { permission: { key: 'module:write' } }] } },
    ]);

    const keys = await service.getForUser('u1');
    expect(keys).toEqual(['workspace:read', 'release:write', 'module:write']);
    expect(mockPrisma.userRoleAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', role: { isActive: true } } }),
    );
  });

  it('caches per user and clears on invalidation', async () => {
    mockPrisma.userRoleAssignment.findMany.mockResolvedValue([
      { role: { permissions: [{ permission: { key: 'workspace:read' } }] } },
    ]);

    await service.getForUser('u1');
    await service.getForUser('u1');
    expect(mockPrisma.userRoleAssignment.findMany).toHaveBeenCalledTimes(1);

    service.clearCache('u1');
    await service.getForUser('u1');
    expect(mockPrisma.userRoleAssignment.findMany).toHaveBeenCalledTimes(2);
  });
});
