import { Test, type TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { PermissionsService } from '../rbac/permissions.service.js';
import { UsersService } from './users.service.js';

describe('UsersService', () => {
  let service: UsersService;

  const mockPrisma = {
    user: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    role: {
      findMany: vi.fn(),
    },
    userRoleAssignment: {
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  const mockPermissions = {
    getForUser: vi.fn(),
    clearCache: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PermissionsService, useValue: mockPermissions },
      ],
    }).compile();

    service = module.get<UsersService>(UsersService);
  });

  it('should return users list with roles', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      {
        id: 'u1',
        name: 'Aarav',
        email: 'admin@engops.local',
        roleAssignments: [{ role: { id: 'r1', name: 'Admin', isActive: true } }],
      },
    ]);

    const result = await service.findAll({ activeOnly: true });
    expect(result).toHaveLength(1);
    expect(result[0].roles).toEqual([{ id: 'r1', name: 'Admin', isActive: true }]);
    expect(mockPrisma.user.findMany).toHaveBeenCalledTimes(1);
  });

  it('should throw NotFoundException when user does not exist', async () => {
    mockPrisma.user.findUnique.mockResolvedValue(null);
    await expect(service.findOne('missing-id')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});