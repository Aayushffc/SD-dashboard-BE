import "dotenv/config";
import bcrypt from "bcryptjs";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error("DATABASE_URL must be set to run the seed script.");
}

const pool = new Pool({ connectionString });
const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });

async function main() {
  console.log("Seeding Engineering Operations Hub (Phase 0)...");

  const defaultPasswordHash = await bcrypt.hash("EngOps@2026", 12);

  await prisma.document.deleteMany({
    where: {
      slug: {
        in: [
          "product-vision-overview",
          "platform-architecture-stack",
          "implementation-roadmap-order",
          "integrations-github-azure-ai",
          "phase-0-database-storage",
        ],
      },
    },
  });

  // 1. Workspace Settings
  await prisma.workspaceSetting.upsert({
    where: { id: "default" },
    update: {},
    create: {
      id: "default",
      workspaceName: "Engineering Operations Hub",
      currentPhase: "Phase 0 — Foundation Workspace",
      description:
        "Centralized internal workspace for planning, documenting, and tracking the Engineering Operations Platform.",
      defaultTimezone: "UTC",
    },
  });

  // 2. Seed RBAC: permission catalogue, system roles, and default user assignments
  const permissionsSeed = [
    { key: "workspace:read", module: "workspace", description: "View the workspace and its content." },
    { key: "module:write", module: "projects", description: "Create, update, and delete projects and project integrations." },
    { key: "documentation:write", module: "documentation", description: "Create and edit documentation." },
    { key: "team:manage", module: "users", description: "Manage users and role assignments." },
    { key: "settings:manage", module: "settings", description: "Manage workspace settings, RBAC, and activity logs." },
    { key: "scheduler:write", module: "scheduler", description: "Create and edit schedules, templates, destinations, and automation rules." },
    { key: "scheduler:approve", module: "scheduler", description: "Approve, delete, or cancel scheduled deliveries." },
    { key: "release:write", module: "releases", description: "Create and edit releases, changes, notes, and templates." },
    { key: "release:approve", module: "releases", description: "Approve, publish, and delete releases." },
    { key: "integration:write", module: "integrations", description: "Connect and manage GitHub, Azure DevOps, and AI integrations." },
    { key: "qa:write", module: "qa", description: "Trigger CI test runs, detect tests, verify repo profiles, and analyze test gaps." },
    { key: "qa:approve", module: "qa", description: "Approve or reject automated QA quality gates for releases." },
  ];

  const permissionMap: Record<string, string> = {};
  for (const perm of permissionsSeed) {
    const saved = await prisma.permission.upsert({
      where: { key: perm.key },
      update: { module: perm.module, description: perm.description },
      create: perm,
    });
    permissionMap[perm.key] = saved.id;
  }

  await prisma.permission.deleteMany({
    where: {
      key: {
        in: [
          "module:delete",
          "roadmap:write",
          "requirement:write",
          "task:write",
          "decision:write",
        ],
      },
    },
  });

  const systemRolesSeed = [
    {
      name: "Admin",
      description: "Full platform access including user, settings, and activity log management.",
      permissions: Object.keys(permissionMap),
    },
    {
      name: "Project Manager",
      description: "Manage projects, releases, automated QA, delivery schedules, and documentation.",
      permissions: [
        "workspace:read",
        "module:write",
        "documentation:write",
        "scheduler:write",
        "scheduler:approve",
        "release:write",
        "release:approve",
        "integration:write",
        "qa:write",
        "qa:approve",
      ],
    },
    {
      name: "Team Member",
      description: "Contribute to projects, repositories, CI testing, releases, and documentation.",
      permissions: [
        "workspace:read",
        "module:write",
        "documentation:write",
        "scheduler:write",
        "release:write",
        "integration:write",
        "qa:write",
      ],
    },
    {
      name: "Viewer",
      description: "Read-only access to the workspace.",
      permissions: ["workspace:read"],
    },
  ];

  const systemRoleMap: Record<string, string> = {};
  for (const roleSeed of systemRolesSeed) {
    const saved = await prisma.role.upsert({
      where: { name: roleSeed.name },
      update: { description: roleSeed.description, isSystem: true },
      create: {
        name: roleSeed.name,
        description: roleSeed.description,
        isSystem: true,
        isActive: true,
      },
    });
    systemRoleMap[roleSeed.name] = saved.id;

    await prisma.rolePermission.deleteMany({ where: { roleId: saved.id } });
    await prisma.rolePermission.createMany({
      data: roleSeed.permissions.map((key) => ({
        roleId: saved.id,
        permissionId: permissionMap[key],
      })),
    });
  }

  // Seed default users and assign their system roles (clean slate, no backfill).
  const usersSeed = [
    {
      email: "admin@engops.local",
      name: "Admin",
      role: "Admin",
      designation: "Principal Platform Architect",
      responsibilities:
        "Overall platform architecture, security governance, infrastructure direction, and Phase 0 foundation oversight.",
    },
    {
      email: "pm@engops.local",
      name: "Project Manager",
      role: "Project Manager",
      designation: "Engineering Operations Lead",
      responsibilities:
        "Roadmap planning, release coordination, requirement triage, and cross-team operational workflows.",
    },
    {
      email: "engineer@engops.local",
      name: "Team Member",
      role: "Team Member",
      designation: "Senior Full-Stack Engineer",
      responsibilities:
        "Core web application implementation, database schema, integrations, and QA automation tooling.",
    },
    {
      email: "viewer@engops.local",
      name: "Viewer",
      role: "Viewer",
      designation: "Engineering Stakeholder",
      responsibilities: "Reviewing project delivery progress, release readiness, and engineering insights.",
    },
  ];

  const seededUsers: Record<string, { id: string }> = {};
  for (const seedUser of usersSeed) {
    const saved = await prisma.user.upsert({
      where: { email: seedUser.email },
      update: { name: seedUser.name },
      create: {
        name: seedUser.name,
        email: seedUser.email,
        passwordHash: defaultPasswordHash,
        designation: seedUser.designation,
        responsibilities: seedUser.responsibilities,
        isActive: true,
      },
    });
    seededUsers[seedUser.role] = saved;

    await prisma.userRoleAssignment.upsert({
      where: {
        userId_roleId: { userId: saved.id, roleId: systemRoleMap[seedUser.role] },
      },
      update: {},
      create: { userId: saved.id, roleId: systemRoleMap[seedUser.role] },
    });
  }
  const admin = seededUsers.Admin;

  // 6. Seed Initial Operational Project (Engineering Operations Platform)
  const engOpsProject = await prisma.project.upsert({
    where: { code: "ENG-OPS" },
    update: {
      name: "Engineering Operations Platform",
      description:
        "Centralized SDLC operations platform connecting: (1) Centralized Engineering Dashboard, (2) Scheduling & Automated Delivery (MOM, Email, Teams), (3) Release Notes Generation (Dev/Staging/Prod), (4) Context-Grounded Requirement-to-Ticket AI (Multi-repo + Docs + Azure Boards), and (5) Automated Testing & QA/Security Reporting.",
      status: "ACTIVE",
      techStack:
        "Next.js 16 (Vercel), React 19, TypeScript, Tailwind CSS, NestJS 12 (Render), Prisma 7, PostgreSQL (Neon), Groq AI (openai/gpt-oss-120b), GitHub OAuth & Actions, Azure DevOps",
      ownerId: admin.id,
    },
    create: {
      code: "ENG-OPS",
      name: "Engineering Operations Platform",
      description:
        "Centralized SDLC operations platform connecting: (1) Centralized Engineering Dashboard, (2) Scheduling & Automated Delivery (MOM, Email, Teams), (3) Release Notes Generation (Dev/Staging/Prod), (4) Context-Grounded Requirement-to-Ticket AI (Multi-repo + Docs + Azure Boards), and (5) Automated Testing & QA/Security Reporting.",
      status: "ACTIVE",
      techStack:
        "Next.js 16 (Vercel), React 19, TypeScript, Tailwind CSS, NestJS 12 (Render), Prisma 7, PostgreSQL (Neon), Groq AI (openai/gpt-oss-120b), GitHub OAuth & Actions, Azure DevOps",
      ownerId: admin.id,
    },
  });

  // 7. Seed Activity Timeline (only if empty)
  const existingActivities = await prisma.activityLog.count();
  if (existingActivities === 0) {
    await prisma.activityLog.create({
      data: {
        action: "DOCUMENTATION_CREATED",
        entityType: "Project",
        entityId: engOpsProject.id,
        entityTitle: engOpsProject.name,
        summary: "Initialized Engineering Operations Hub workspace.",
        actorId: admin.id,
      },
    });
  }

  // ============================================================================
  // 8b. Scheduling & Automated Delivery Starter Templates & Destinations
  // ============================================================================
  const starterTemplates = [
    {
      slug: "daily-engineering-update",
      name: "Daily Engineering Update",
      description: "Daily standup summary covering completed work, next steps, and blockers.",
      contentType: "DAILY_UPDATE" as const,
      subjectTemplate: "[{{ProjectName}}] Daily Engineering Update — {{Date}}",
      bodyTemplate: [
        "# Daily Engineering Update: {{ProjectName}}",
        "**Date:** {{Date}}",
        "",
        "## Completed Today",
        "{{CompletedWork}}",
        "",
        "## Next Steps",
        "{{NextSteps}}",
        "",
        "## Blockers & Risks",
        "{{Blockers}}",
      ].join("\n"),
      variables: ["ProjectName", "Date", "CompletedWork", "NextSteps", "Blockers"],
      isSystem: true,
    },
    {
      slug: "weekly-project-report",
      name: "Weekly Project Report",
      description: "Weekly executive & engineering summary with progress, pending items, and risks.",
      contentType: "WEEKLY_REPORT" as const,
      subjectTemplate: "Weekly Engineering Report — {{ProjectName}} ({{WeekRange}})",
      bodyTemplate: [
        "# Weekly Engineering Report: {{ProjectName}}",
        "**Reporting Period:** {{WeekRange}}",
        "**Lead:** {{OwnerName}}",
        "",
        "## Highlights & Delivered Work",
        "{{Highlights}}",
        "",
        "## In Progress / Pending",
        "{{PendingWork}}",
        "",
        "## Risks & Decisions Needed",
        "{{Risks}}",
      ].join("\n"),
      variables: ["ProjectName", "WeekRange", "OwnerName", "Highlights", "PendingWork", "Risks"],
      isSystem: true,
    },
    {
      slug: "mom-template",
      name: "Meeting Minutes (MOM)",
      description: "Structured meeting minutes with attendees, discussion summary, decisions, and action items.",
      contentType: "MOM" as const,
      subjectTemplate: "{{ProjectName}} – {{MeetingTitle}} – MOM ({{Date}})",
      bodyTemplate: [
        "# Meeting Minutes: {{MeetingTitle}}",
        "**Project:** {{ProjectName}} | **Date:** {{Date}}",
        "**Attendees:** {{Attendees}}",
        "",
        "## Agenda & Discussion Summary",
        "{{DiscussionSummary}}",
        "",
        "## Key Decisions",
        "{{Decisions}}",
        "",
        "## Action Items",
        "{{ActionItems}}",
      ].join("\n"),
      variables: [
        "ProjectName",
        "MeetingTitle",
        "Date",
        "Attendees",
        "DiscussionSummary",
        "Decisions",
        "ActionItems",
      ],
      isSystem: true,
    },
    {
      slug: "release-announcement",
      name: "Release Announcement",
      description: "Structured release announcement for Development, Staging, or Production environments.",
      contentType: "RELEASE_NOTES" as const,
      subjectTemplate: "[{{Environment}}] {{ProjectName}} Release {{Version}} Published",
      bodyTemplate: [
        "# {{ProjectName}} — {{Environment}} Release {{Version}}",
        "",
        "## New Features",
        "{{Features}}",
        "",
        "## Bug Fixes & Improvements",
        "{{Fixes}}",
        "",
        "## Deployment & Verification Notes",
        "{{DeploymentNotes}}",
      ].join("\n"),
      variables: ["ProjectName", "Environment", "Version", "Features", "Fixes", "DeploymentNotes"],
      isSystem: true,
    },
    {
      slug: "qa-report-notification",
      name: "QA Report Notification",
      description: "Automated QA execution summary with pass/fail counts and failed test cases.",
      contentType: "QA_REPORT" as const,
      subjectTemplate: "QA Execution Report — {{ProjectName}} ({{Status}})",
      bodyTemplate: [
        "# QA Execution Report: {{ProjectName}}",
        "**Status:** {{Status}} | **Passed:** {{PassedCount}} | **Failed:** {{FailedCount}}",
        "",
        "## Summary",
        "{{Summary}}",
        "",
        "## Failed Test Cases & Next Steps",
        "{{FailedDetails}}",
      ].join("\n"),
      variables: ["ProjectName", "Status", "PassedCount", "FailedCount", "Summary", "FailedDetails"],
      isSystem: true,
    },
    {
      slug: "security-report-notification",
      name: "Security Report Notification",
      description: "Vulnerability & dependency scan summary for restricted security channels and leads.",
      contentType: "SECURITY_REPORT" as const,
      subjectTemplate: "[SECURITY] {{ProjectName}} Scan Summary — {{SeveritySummary}}",
      bodyTemplate: [
        "# Security Scan Report: {{ProjectName}}",
        "**Scanner:** {{ScannerName}} | **Severity Summary:** {{SeveritySummary}}",
        "",
        "## Findings Overview",
        "{{FindingsOverview}}",
        "",
        "## Recommended Remediation",
        "{{RemediationSteps}}",
      ].join("\n"),
      variables: [
        "ProjectName",
        "ScannerName",
        "SeveritySummary",
        "FindingsOverview",
        "RemediationSteps",
      ],
      isSystem: true,
    },
  ];

  for (const tpl of starterTemplates) {
    await prisma.contentTemplate.upsert({
      where: { slug: tpl.slug },
      update: {
        name: tpl.name,
        description: tpl.description,
        contentType: tpl.contentType,
        subjectTemplate: tpl.subjectTemplate,
        bodyTemplate: tpl.bodyTemplate,
        variables: tpl.variables,
        isSystem: tpl.isSystem,
      },
      create: {
        ...tpl,
        createdById: admin.id,
      },
    });
  }

  const existingDashboardDest = await prisma.deliveryDestination.findFirst({
    where: { channelType: "DASHBOARD", isDefault: true },
  });
  if (!existingDashboardDest) {
    await prisma.deliveryDestination.create({
      data: {
        name: "Internal Dashboard Communication Log",
        description: "Permanent internal communication record visible in the Engineering Operations Hub.",
        channelType: "DASHBOARD",
        isDefault: true,
        isActive: true,
        createdById: admin.id,
      },
    });
  }

  // ============================================================================
  // 8c. Release Notes Starter Templates
  // ============================================================================
  const releaseTemplatesSeed = [
    {
      slug: "standard-product-release",
      name: "Standard Product Release",
      description: "Balanced release notes covering new features, improvements, and bug fixes.",
      releaseType: "MINOR" as const,
      defaultAudience: "INTERNAL" as const,
      categories: ["NEW_FEATURES", "IMPROVEMENTS", "BUG_FIXES", "INFRASTRUCTURE"] as (
        | "NEW_FEATURES"
        | "IMPROVEMENTS"
        | "BUG_FIXES"
        | "INFRASTRUCTURE"
      )[],
      templateBody: [
        "# {{ProjectName}} {{ReleaseVersion}}",
        "",
        "## Release Summary",
        "{{ReleaseSummary}}",
        "",
        "## New Features",
        "{{NewFeatures}}",
        "",
        "## Improvements",
        "{{Improvements}}",
        "",
        "## Bug Fixes",
        "{{BugFixes}}",
        "",
        "## Infrastructure",
        "{{Infrastructure}}",
      ].join("\n"),
      requireApproval: true,
      isSystem: true,
    },
    {
      slug: "hotfix-release",
      name: "Hotfix Release",
      description: "Concise urgent production fix notes with root cause and verification steps.",
      releaseType: "HOTFIX" as const,
      defaultAudience: "TECHNICAL" as const,
      categories: ["BUG_FIXES", "SECURITY", "KNOWN_ISSUES"] as (
        | "BUG_FIXES"
        | "SECURITY"
        | "KNOWN_ISSUES"
      )[],
      templateBody: [
        "# [HOTFIX] {{ProjectName}} {{ReleaseVersion}}",
        "",
        "## Summary",
        "{{ReleaseSummary}}",
        "",
        "## Bug Fixes & Security",
        "{{BugFixes}}",
        "",
        "## Verification & Known Issues",
        "{{KnownIssues}}",
      ].join("\n"),
      requireApproval: true,
      isSystem: true,
    },
    {
      slug: "major-release",
      name: "Major Release",
      description: "Comprehensive release notes highlighting breaking changes, upgrades, and new capabilities.",
      releaseType: "MAJOR" as const,
      defaultAudience: "BUSINESS" as const,
      categories: [
        "NEW_FEATURES",
        "BREAKING_CHANGES",
        "IMPROVEMENTS",
        "DEPRECATED",
        "INFRASTRUCTURE",
      ] as (
        | "NEW_FEATURES"
        | "BREAKING_CHANGES"
        | "IMPROVEMENTS"
        | "DEPRECATED"
        | "INFRASTRUCTURE"
      )[],
      templateBody: [
        "# {{ProjectName}} {{ReleaseVersion}} (Major Release)",
        "",
        "## Executive Summary",
        "{{ReleaseSummary}}",
        "",
        "## Breaking Changes",
        "{{BreakingChanges}}",
        "",
        "## New Features",
        "{{NewFeatures}}",
        "",
        "## Improvements & Deprecated",
        "{{Improvements}}",
      ].join("\n"),
      requireApproval: true,
      isSystem: true,
    },
    {
      slug: "technical-engineering-release",
      name: "Technical Release",
      description: "Detailed engineering release notes with API, schema, CI/CD, and performance details.",
      releaseType: "PATCH" as const,
      defaultAudience: "TECHNICAL" as const,
      categories: [
        "NEW_FEATURES",
        "PERFORMANCE",
        "INFRASTRUCTURE",
        "BUG_FIXES",
        "INTERNAL_CHANGES",
      ] as (
        | "NEW_FEATURES"
        | "PERFORMANCE"
        | "INFRASTRUCTURE"
        | "BUG_FIXES"
        | "INTERNAL_CHANGES"
      )[],
      templateBody: [
        "# {{ProjectName}} {{ReleaseVersion}} — Technical Notes",
        "",
        "## Summary",
        "{{ReleaseSummary}}",
        "",
        "## Changes",
        "{{NewFeatures}}",
        "",
        "## Performance & Infrastructure",
        "{{Infrastructure}}",
        "",
        "## Fixes & Internal Maintenance",
        "{{BugFixes}}",
      ].join("\n"),
      requireApproval: false,
      isSystem: true,
    },
    {
      slug: "customer-announcement",
      name: "Customer Announcement",
      description: "Clean, public-safe release summary excluding internal infrastructure and refactoring.",
      releaseType: "MINOR" as const,
      defaultAudience: "USER_FACING" as const,
      categories: ["NEW_FEATURES", "IMPROVEMENTS", "BUG_FIXES"] as (
        | "NEW_FEATURES"
        | "IMPROVEMENTS"
        | "BUG_FIXES"
      )[],
      templateBody: [
        "# What's New in {{ProjectName}} {{ReleaseVersion}}",
        "",
        "{{ReleaseSummary}}",
        "",
        "## New Features",
        "{{NewFeatures}}",
        "",
        "## Improvements",
        "{{Improvements}}",
        "",
        "## Fixes",
        "{{BugFixes}}",
      ].join("\n"),
      requireApproval: true,
      isSystem: true,
    },
  ];

  for (const rt of releaseTemplatesSeed) {
    await prisma.releaseTemplate.upsert({
      where: { slug: rt.slug },
      update: {
        name: rt.name,
        description: rt.description,
        releaseType: rt.releaseType,
        defaultAudience: rt.defaultAudience,
        categories: rt.categories,
        templateBody: rt.templateBody,
        requireApproval: rt.requireApproval,
        isSystem: rt.isSystem,
      },
      create: {
        ...rt,
        createdById: admin.id,
      },
    });
  }

  console.log("Seed complete.");
}

main()
  .catch((error) => {
    console.error("Seed error:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
    await pool.end();
  });
