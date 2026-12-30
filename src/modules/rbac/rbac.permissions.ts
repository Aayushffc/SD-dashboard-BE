export interface CanonicalPermissionDef {
  key: string;
  module: string;
  description: string;
}

/**
 * Single source of truth for permissions enforced across EngOps Hub controllers and UI.
 */
export const CANONICAL_PERMISSIONS: readonly CanonicalPermissionDef[] = [
  {
    key: 'workspace:read',
    module: 'workspace',
    description: 'View dashboards, projects, repositories, releases, schedules, and docs.',
  },
  {
    key: 'module:write',
    module: 'projects',
    description: 'Create, update, and delete projects and project connections.',
  },
  {
    key: 'documentation:write',
    module: 'documentation',
    description: 'Create, edit, restore, and open documentation pull requests.',
  },
  {
    key: 'integration:write',
    module: 'integrations',
    description: 'Connect GitHub/Azure DevOps, run AI tools, and dispatch CI workflows.',
  },
  {
    key: 'qa:write',
    module: 'qa',
    description: 'Detect repository tests, ingest CI test runs, and analyze test coverage.',
  },
  {
    key: 'release:write',
    module: 'releases',
    description: 'Create releases, curate PR changes, and generate or edit release notes.',
  },
  {
    key: 'release:approve',
    module: 'releases',
    description: 'Publish release notes to GitHub/Teams/Email and delete releases.',
  },
  {
    key: 'scheduler:write',
    module: 'scheduler',
    description: 'Create and edit delivery schedules, templates, channels, and automation rules.',
  },
  {
    key: 'scheduler:approve',
    module: 'scheduler',
    description: 'Approve pending deliveries and delete schedules or channels.',
  },
  {
    key: 'team:manage',
    module: 'users',
    description: 'Invite users, manage account status, and assign user roles.',
  },
  {
    key: 'settings:manage',
    module: 'settings',
    description: 'Manage workspace settings, email providers, role permissions, and activity logs.',
  },
] as const;

export const CANONICAL_PERMISSION_KEYS = new Set<string>(
  CANONICAL_PERMISSIONS.map((p) => p.key),
);

export const OBSOLETE_PERMISSION_KEYS = [
  'module:delete',
  'roadmap:write',
  'requirement:write',
  'task:write',
  'decision:write',
  'qa:approve',
] as const;
