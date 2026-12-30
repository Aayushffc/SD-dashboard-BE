import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import type { CreateRoleDto } from './dto/create-role.dto.js';
import type { SetRolePermissionsDto } from './dto/set-role-permissions.dto.js';
import type { SetUserRolesDto } from './dto/set-user-roles.dto.js';
import type { UpdateRoleDto } from './dto/update-role.dto.js';
import { PermissionsService } from './permissions.service.js';
import {
  CANONICAL_PERMISSIONS,
  CANONICAL_PERMISSION_KEYS,
  OBSOLETE_PERMISSION_KEYS,
} from './rbac.permissions.js';

const ROLE_PUBLIC_SELECT = {
  id: true,
  name: true,
  description: true,
  isSystem: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class RbacService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsService: PermissionsService,
  ) {}

  async onModuleInit() {
    await this.reconcileCanonicalPermissions();
  }

  async reconcileCanonicalPermissions() {
    if (
      !this.prisma?.permission ||
      typeof this.prisma.permission.deleteMany !== 'function' ||
      typeof this.prisma.permission.upsert !== 'function'
    ) {
      return;
    }
    try {
      await this.prisma.permission.deleteMany({
        where: { key: { in: [...OBSOLETE_PERMISSION_KEYS] } },
      });
      for (const perm of CANONICAL_PERMISSIONS) {
        await this.prisma.permission.upsert({
          where: { key: perm.key },
          update: { module: perm.module, description: perm.description },
          create: perm,
        });
      }
      this.permissionsService.clearCache();
    } catch {
      // Ignore reconciliation errors if schema is not migrated yet during CLI tasks
    }
  }

  // ---------------------------------------------------------------- permissions

  async findPermissions() {
    const permissions = await this.prisma.permission.findMany({
      orderBy: [{ module: 'asc' }, { key: 'asc' }],
    });
    const canonical = permissions.filter((p) => CANONICAL_PERMISSION_KEYS.has(p.key));
    const modules = new Map<string, typeof canonical>();
    for (const permission of canonical) {
      const list = modules.get(permission.module) ?? [];
      list.push(permission);
      modules.set(permission.module, list);
    }
    return [...modules.entries()].map(([module, items]) => ({
      module,
      permissions: items,
    }));
  }

  async findRolePermissions(roleId: string) {
    await this.ensureRoleExists(roleId);
    const links = await this.prisma.rolePermission.findMany({
      where: { roleId },
      include: { permission: true },
    });
    return links.map((link) => link.permission);
  }

  async setRolePermissions(roleId: string, dto: SetRolePermissionsDto) {
    const role = await this.ensureRoleExists(roleId);
    const keys = [...new Set(dto.permissionKeys)];
    const permissions = await this.prisma.permission.findMany({
      where: { key: { in: keys } },
    });
    const foundKeys = new Set(permissions.map((p) => p.key));
    const missing = keys.filter((key) => !foundKeys.has(key));
    if (missing.length > 0) {
      throw new BadRequestException(`Unknown permission keys: ${missing.join(', ')}`);
    }

    await this.prisma.$transaction([
      this.prisma.rolePermission.deleteMany({ where: { roleId } }),
      this.prisma.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId,
          permissionId: permission.id,
        })),
      }),
    ]);

    this.permissionsService.clearCache();
    return this.findRolePermissions(role.id);
  }

  // ---------------------------------------------------------------- roles

  async findRoles() {
    const roles = await this.prisma.role.findMany({
      orderBy: [{ isSystem: 'desc' }, { name: 'asc' }],
      include: {
        _count: { select: { permissions: true, users: true } },
        permissions: { include: { permission: { select: { key: true } } } },
      },
    });
    return roles.map(({ permissions, ...role }) => ({
      ...role,
      permissionKeys: permissions.map((link) => link.permission.key),
    }));
  }

  async findRole(id: string) {
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { permissions: { include: { permission: true } } },
    });
    if (!role) {
      throw new NotFoundException(`Role ${id} not found`);
    }
    return {
      ...role,
      permissions: role.permissions.map((link) => link.permission),
    };
  }

  async createRole(dto: CreateRoleDto) {
    const existing = await this.prisma.role.findUnique({
      where: { name: dto.name },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`Role with name ${dto.name} already exists`);
    }

    const keys = [...new Set(dto.permissionKeys)];
    const permissions = keys.length
      ? await this.prisma.permission.findMany({
          where: { key: { in: keys } },
        })
      : [];
    const foundKeys = new Set(permissions.map((p) => p.key));
    const missing = keys.filter((key) => !foundKeys.has(key));
    if (missing.length > 0) {
      throw new BadRequestException(`Unknown permission keys: ${missing.join(', ')}`);
    }

    return this.prisma.role.create({
      data: {
        name: dto.name,
        description: dto.description ?? null,
        isSystem: false,
        isActive: true,
        permissions: {
          create: permissions.map((permission) => ({
            permissionId: permission.id,
          })),
        },
      },
      select: ROLE_PUBLIC_SELECT,
    });
  }

  async updateRole(id: string, dto: UpdateRoleDto) {
    const role = await this.ensureRoleExists(id);
    if (dto.name !== undefined) {
      const existing = await this.prisma.role.findUnique({
        where: { name: dto.name },
        select: { id: true },
      });
      if (existing && existing.id !== role.id) {
        throw new ConflictException(`Role with name ${dto.name} already exists`);
      }
    }

    const updated = await this.prisma.role.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(dto.description !== undefined
          ? { description: dto.description }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      select: ROLE_PUBLIC_SELECT,
    });
    // isActive affects effective permissions for every user holding this role.
    if (dto.isActive !== undefined) {
      this.permissionsService.clearCache();
    }
    return updated;
  }

  async deleteRole(id: string) {
    const role = await this.ensureRoleExists(id);
    if (role.isSystem) {
      throw new BadRequestException('System roles cannot be deleted');
    }
    const userCount = await this.prisma.userRoleAssignment.count({
      where: { roleId: id },
    });
    if (userCount > 0) {
      throw new ConflictException(
        `Role ${role.name} is assigned to ${userCount} user(s) and cannot be deleted`,
      );
    }
    await this.prisma.role.delete({ where: { id } });
    this.permissionsService.clearCache();
  }

  // ---------------------------------------------------------------- user roles

  async findUserRoles(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException(`User ${userId} not found`);
    }
    const links = await this.prisma.userRoleAssignment.findMany({
      where: { userId },
      include: { role: { select: ROLE_PUBLIC_SELECT } },
    });
    return links.map((link) => link.role);
  }

  async setUserRoles(userId: string, dto: SetUserRolesDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });
    if (!user) {
      throw new NotFoundException(`User ${userId} not found`);
    }
    const roleIds = [...new Set(dto.roleIds)];
    const roles = await this.prisma.role.findMany({
      where: { id: { in: roleIds } },
    });
    const foundIds = new Set(roles.map((r) => r.id));
    const missing = roleIds.filter((id) => !foundIds.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(`Unknown role ids: ${missing.join(', ')}`);
    }

    await this.prisma.$transaction([
      this.prisma.userRoleAssignment.deleteMany({ where: { userId } }),
      this.prisma.userRoleAssignment.createMany({
        data: roles.map((role) => ({ userId, roleId: role.id })),
      }),
    ]);

    this.permissionsService.clearCache(userId);
    return this.findUserRoles(userId);
  }

  // ---------------------------------------------------------------- helpers

  private async ensureRoleExists(id: string) {
    const role = await this.prisma.role.findUnique({ where: { id } });
    if (!role) {
      throw new NotFoundException(`Role ${id} not found`);
    }
    return role;
  }
}