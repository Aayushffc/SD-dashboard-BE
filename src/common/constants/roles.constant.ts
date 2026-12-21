import type { UserRole } from '@prisma/client';

export const ROLES_KEY = 'roles';
export const IS_PUBLIC_KEY = 'isPublic';

export type Permission =
  | 'workspace:read'
  | 'module:write'
  | 'module:delete'
  | 'requirement:write'
  | 'task:write'
  | 'decision:write'
  | 'documentation:write'
  | 'roadmap:write'
  | 'team:manage'
  | 'settings:manage';

export const ROLE_PERMISSIONS: Record<UserRole, ReadonlySet<Permission>> = {
  ADMIN: new Set<Permission>([
    'workspace:read',
    'module:write',
    'module:delete',
    'requirement:write',
    'task:write',
    'decision:write',
    'documentation:write',
    'roadmap:write',
    'team:manage',
    'settings:manage',
  ]),
  PROJECT_MANAGER: new Set<Permission>([
    'workspace:read',
    'module:write',
    'requirement:write',
    'task:write',
    'decision:write',
    'documentation:write',
    'roadmap:write',
  ]),
  TEAM_MEMBER: new Set<Permission>([
    'workspace:read',
    'module:write',
    'requirement:write',
    'task:write',
    'decision:write',
    'documentation:write',
  ]),
  VIEWER: new Set<Permission>(['workspace:read']),
};
