import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import bcrypt from 'bcryptjs';
import { PrismaService } from '../../database/prisma.service.js';
import { PermissionsService } from '../rbac/permissions.service.js';
import type { CreateUserDto } from './dto/create-user.dto.js';
import type { QueryUsersDto } from './dto/query-users.dto.js';
import type { UpdateUserDto } from './dto/update-user.dto.js';

const USER_PUBLIC_SELECT = {
  id: true,
  name: true,
  email: true,
  designation: true,
  responsibilities: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
  roleAssignments: {
    include: { role: { select: { id: true, name: true, isActive: true } } },
  },
} as const;

function withRoles<T extends { roleAssignments: { role: unknown }[] }>(user: T) {
  const { roleAssignments, ...rest } = user;
  return { ...rest, roles: roleAssignments.map((link) => link.role) };
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly permissionsService: PermissionsService,
  ) {}

  async findAll(query: QueryUsersDto = {}) {
    const search = query.search?.trim();
    const users = await this.prisma.user.findMany({
      where: {
        ...(query.roleId
          ? { roleAssignments: { some: { roleId: query.roleId } } }
          : {}),
        ...(query.activeOnly ? { isActive: true } : {}),
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { email: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      orderBy: { createdAt: 'asc' },
      select: USER_PUBLIC_SELECT,
    });
    return users.map(withRoles);
  }

  async findOne(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: USER_PUBLIC_SELECT,
    });
    if (!user) {
      throw new NotFoundException(`User ${id} not found`);
    }
    return withRoles(user);
  }

  async create(dto: CreateUserDto) {
    const email = dto.email.toLowerCase().trim();
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(`User with email ${email} already exists`);
    }

    const roleIds = await this.validateRoleIds(dto.roleIds);
    const passwordHash = dto.password
      ? await bcrypt.hash(dto.password, 12)
      : null;

    const user = await this.prisma.user.create({
      data: {
        name: dto.name,
        email,
        passwordHash,
        designation: dto.designation ?? null,
        responsibilities: dto.responsibilities ?? null,
        isActive: true,
        roleAssignments: {
          create: roleIds.map((roleId) => ({ roleId })),
        },
      },
      select: USER_PUBLIC_SELECT,
    });
    return withRoles(user);
  }

  async update(id: string, dto: UpdateUserDto) {
    await this.findOne(id);
    const roleIds =
      dto.roleIds !== undefined ? await this.validateRoleIds(dto.roleIds) : undefined;

    const user = await this.prisma.$transaction(async (tx) => {
      if (roleIds !== undefined) {
        await tx.userRoleAssignment.deleteMany({ where: { userId: id } });
        if (roleIds.length > 0) {
          await tx.userRoleAssignment.createMany({
            data: roleIds.map((roleId) => ({ userId: id, roleId })),
          });
        }
      }
      return tx.user.update({
        where: { id },
        data: {
          ...(dto.name !== undefined ? { name: dto.name } : {}),
          ...(dto.designation !== undefined ? { designation: dto.designation } : {}),
          ...(dto.responsibilities !== undefined
            ? { responsibilities: dto.responsibilities }
            : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
        select: USER_PUBLIC_SELECT,
      });
    });

    if (roleIds !== undefined) {
      this.permissionsService.clearCache(id);
    }
    return withRoles(user);
  }

  private async validateRoleIds(roleIds: string[]): Promise<string[]> {
    const unique = [...new Set(roleIds)];
    if (unique.length === 0) return unique;
    const roles = await this.prisma.role.findMany({
      where: { id: { in: unique } },
      select: { id: true },
    });
    const found = new Set(roles.map((r) => r.id));
    const missing = unique.filter((id) => !found.has(id));
    if (missing.length > 0) {
      throw new BadRequestException(`Unknown role ids: ${missing.join(', ')}`);
    }
    return unique;
  }
}