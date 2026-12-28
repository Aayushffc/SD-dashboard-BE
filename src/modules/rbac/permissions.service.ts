import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';

const CACHE_TTL_MS = 60_000;

@Injectable()
export class PermissionsService {
  private readonly cache = new Map<string, { keys: string[]; expiresAt: number }>();

  constructor(private readonly prisma: PrismaService) {}

  /** Resolves the union of permission keys granted by all active roles assigned to the user. */
  async getForUser(userId: string): Promise<string[]> {
    const cached = this.cache.get(userId);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.keys;
    }

    const links = await this.prisma.userRoleAssignment.findMany({
      where: { userId, role: { isActive: true } },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { key: true } } } },
          },
        },
      },
    });

    const keys = [
      ...new Set(
        links.flatMap((link) =>
          link.role.permissions.map((rp) => rp.permission.key),
        ),
      ),
    ];

    this.cache.set(userId, { keys, expiresAt: Date.now() + CACHE_TTL_MS });
    return keys;
  }

  /** Returns the names of all active roles assigned to the user. */
  async getRoleNamesForUser(userId: string): Promise<string[]> {
    const links = await this.prisma.userRoleAssignment.findMany({
      where: { userId, role: { isActive: true } },
      select: { role: { select: { name: true } } },
      orderBy: { role: { name: 'asc' } },
    });
    return links.map((link) => link.role.name);
  }

  /** Call after any mutation to roles, role permissions, or user-role assignments. */
  clearCache(userId?: string): void {
    if (userId) {
      this.cache.delete(userId);
    } else {
      this.cache.clear();
    }
  }
}