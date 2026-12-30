import { Test, type TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { PermissionsService } from './permissions.service.js';
import { RbacService } from './rbac.service.js';

describe('RbacService', () => {
  let service: RbacService;

  const mockPermissions = {
    getForUser: vi.fn(),
    clearCache: vi.fn(),
  };

  const mockPrisma = {
    permission: {
      findMany: vi.fn(),
    },
    role: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
    },
    rolePermission: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
    },
    user: {
      findUnique: vi.fn(),
    },
    userRoleAssignment: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      count: vi.fn(),
    },
    $transaction: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RbacService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: PermissionsService, useValue: mockPermissions },
      ],
    }).compile();

    service = module.get<RbacService>(RbacService);
  });

  describe('permissions', () => {
    it('should group canonical permissions by module and omit obsolete keys', async () => {
      mockPrisma.permission.findMany.mockResolvedValue([
        { id: 'p1', key: 'workspace:read', module: 'workspace' },
        { id: 'p2', key: 'module:write', module: 'projects' },
        { id: 'p3', key: 'release:write', module: 'releases' },
        { id: 'p4', key: 'decision:write', module: 'decisions' },
        { id: 'p5', key: 'task:write', module: 'tasks' },
      ]);

      const result = await service.findPermissions();
      expect(result).toHaveLength(3);
      expect(result.map((group) => group.module)).toEqual([
        'workspace',
        'projects',
        'releases',
      ]);
      expect(result.every((group) => group.permissions.length === 1)).toBe(true);
    });

    it('should reject unknown permission keys when assigning', async () => {
      mockPrisma.role.findUnique.mockResolvedValue({ id: 'r1', isSystem: false });
      mockPrisma.permission.findMany.mockResolvedValue([]);

      await expect(
        service.setRolePermissions('r1', { permissionKeys: ['nope:read'] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should replace role permissions in a transaction', async () => {
      mockPrisma.role.findUnique.mockResolvedValue({ id: 'r1', isSystem: false });
      mockPrisma.permission.findMany.mockResolvedValue([
        { id: 'p1', key: 'workspace:read' },
      ]);
      mockPrisma.$transaction.mockResolvedValue([]);
      mockPrisma.rolePermission.findMany.mockResolvedValue([
        { permission: { id: 'p1', key: 'workspace:read' } },
      ]);

      const result = await service.setRolePermissions('r1', {
        permissionKeys: ['workspace:read'],
      });
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
    });
  });

  describe('roles', () => {
    it('should list roles with flattened permission keys', async () => {
      mockPrisma.role.findMany.mockResolvedValue([
        {
          id: 'r1',
          name: 'Admin',
          isSystem: true,
          _count: { permissions: 1, users: 2 },
          permissions: [{ permission: { key: 'workspace:read' } }],
        },
      ]);

      const result = await service.findRoles();
      expect(result).toEqual([
        {
          id: 'r1',
          name: 'Admin',
          isSystem: true,
          _count: { permissions: 1, users: 2 },
          permissionKeys: ['workspace:read'],
        },
      ]);
    });

    it('should throw NotFoundException when role does not exist', async () => {
      mockPrisma.role.findUnique.mockResolvedValue(null);
      await expect(service.findRole('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('should throw ConflictException when role name is taken', async () => {
      mockPrisma.role.findUnique.mockResolvedValue({ id: 'other' });

      await expect(
        service.createRole({ name: 'Admin', permissionKeys: [] }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('should create a custom role with permissions', async () => {
      mockPrisma.role.findUnique.mockResolvedValue(null);
      mockPrisma.permission.findMany.mockResolvedValue([
        { id: 'p1', key: 'workspace:read' },
      ]);
      mockPrisma.role.create.mockResolvedValue({ id: 'r2', name: 'Auditor' });

      const result = await service.createRole({
        name: 'Auditor',
        permissionKeys: ['workspace:read'],
      });
      expect(result).toEqual({ id: 'r2', name: 'Auditor' });
      expect(mockPrisma.role.create).toHaveBeenCalledTimes(1);
    });

    it('should block deletion of system roles', async () => {
      mockPrisma.role.findUnique.mockResolvedValue({ id: 'r1', isSystem: true });

      await expect(service.deleteRole('r1')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('should block deletion of roles assigned to users', async () => {
      mockPrisma.role.findUnique.mockResolvedValue({ id: 'r1', isSystem: false });
      mockPrisma.userRoleAssignment.count.mockResolvedValue(2);

      await expect(service.deleteRole('r1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('should delete an unassigned custom role', async () => {
      mockPrisma.role.findUnique.mockResolvedValue({ id: 'r1', isSystem: false });
      mockPrisma.userRoleAssignment.count.mockResolvedValue(0);
      mockPrisma.role.delete.mockResolvedValue({ id: 'r1' });

      await service.deleteRole('r1');
      expect(mockPrisma.role.delete).toHaveBeenCalledTimes(1);
    });
  });

  describe('user roles', () => {
    it('should throw NotFoundException when user does not exist', async () => {
      mockPrisma.user.findUnique.mockResolvedValue(null);
      await expect(service.findUserRoles('missing')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('should reject unknown role ids when assigning', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1' });
      mockPrisma.role.findMany.mockResolvedValue([]);

      await expect(
        service.setUserRoles('u1', { roleIds: ['nope'] }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('should replace user roles in a transaction', async () => {
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'u1' });
      mockPrisma.role.findMany.mockResolvedValue([{ id: 'r1' }]);
      mockPrisma.$transaction.mockResolvedValue([]);
      mockPrisma.userRoleAssignment.findMany.mockResolvedValue([
        { role: { id: 'r1', name: 'Admin' } },
      ]);

      const result = await service.setUserRoles('u1', { roleIds: ['r1'] });
      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
    });
  });
});
