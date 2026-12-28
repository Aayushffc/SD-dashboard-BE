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
    { key: "requirement:write", module: "requirements", description: "Create and edit requirements." },
    { key: "task:write", module: "tasks", description: "Create and edit tasks." },
    { key: "decision:write", module: "decisions", description: "Record and edit decisions." },
    { key: "documentation:write", module: "documentation", description: "Create and edit documentation." },
    { key: "team:manage", module: "users", description: "Manage users and role assignments." },
    { key: "settings:manage", module: "settings", description: "Manage workspace settings and RBAC." },
    { key: "scheduler:write", module: "scheduler", description: "Create and edit schedules, templates, destinations, and automation rules." },
    { key: "scheduler:approve", module: "scheduler", description: "Approve, delete, or cancel scheduled deliveries." },
    { key: "release:write", module: "releases", description: "Create and edit releases, changes, notes, and templates." },
    { key: "release:approve", module: "releases", description: "Approve, publish, and delete releases." },
    { key: "integration:write", module: "integrations", description: "Connect and manage GitHub, Azure DevOps, and AI integrations." },
    { key: "qa:write", module: "qa", description: "Create and edit QA test suites, test cases, test runs, and defects." },
    { key: "qa:approve", module: "qa", description: "Approve QA quality gates, verify defects, and delete QA records." },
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
    where: { key: { in: ["module:delete", "roadmap:write"] } },
  });

  const systemRolesSeed = [
    {
      name: "Admin",
      description: "Full platform access including user and role management.",
      permissions: Object.keys(permissionMap),
    },
    {
      name: "Project Manager",
      description: "Manage projects, requirements, tasks, decisions, and documentation.",
      permissions: [
        "workspace:read",
        "module:write",
        "requirement:write",
        "task:write",
        "decision:write",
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
      description: "Contribute to projects, requirements, tasks, decisions, and documentation.",
      permissions: [
        "workspace:read",
        "module:write",
        "requirement:write",
        "task:write",
        "decision:write",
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
  const pm = seededUsers["Project Manager"];
  const engineer = seededUsers["Team Member"];

  // 6. Seed Requirements
  const requirementsSeed = [
    {
      code: "REQ-001",
      title: "Role-Based Access Control for Internal Workspace",
      description:
        "Support Admin, Project Manager, Team Member, and Viewer roles across all Phase 0 workspace actions and settings.",
      type: "SECURITY" as const,
      status: "APPROVED" as const,
      priority: "CRITICAL" as const,
      acceptanceCriteria:
        "- Unauthenticated users are redirected to /login\n- Viewers have read-only access\n- Admins can manage users and workspace settings",
      dependenciesNote: "Auth.js session and Prisma User model.",
      ownerId: admin.id,
    },
    {
      code: "REQ-002",
      title: "Project Workspace Operations",
      description:
        "Manage project settings, requirements, tasks, releases, and documentation in project workspaces.",
      type: "FUNCTIONAL" as const,
      status: "IN_PROGRESS" as const,
      priority: "HIGH" as const,
      acceptanceCriteria:
        "- Filter and search project work\n- Manage project records and linked engineering work",
      dependenciesNote: "Project and project work item tables.",
      ownerId: engineer.id,
    },
    {
      code: "REQ-003",
      title: "Human Approval Gate for Release Note Publishing",
      description:
        "Generated release notes must enter a review state before being published to Microsoft Teams or email.",
      type: "FUNCTIONAL" as const,
      status: "PROPOSED" as const,
      priority: "HIGH" as const,
      acceptanceCriteria:
        "- Draft release notes are editable by Project Managers\n- Publishing requires explicit approval action",
      dependenciesNote: "Project channels and release notes.",
      ownerId: pm.id,
    },
    {
      code: "REQ-004",
      title: "Provider-Independent AI Model Abstraction",
      description:
        "Abstract OpenAI and AWS Bedrock behind a unified interface so tasks can select models by cost, latency, and capability.",
      type: "TECHNICAL" as const,
      status: "PROPOSED" as const,
      priority: "HIGH" as const,
      acceptanceCriteria:
        "- Single AI service interface\n- Audit logging of prompts, model used, and token usage",
      dependenciesNote: "Project documentation and repository context.",
      ownerId: admin.id,
    },
  ];

  const reqMap: Record<string, { id: string }> = {};
  for (const req of requirementsSeed) {
    reqMap[req.code] = await prisma.requirement.upsert({
      where: { code: req.code },
      update: req,
      create: req,
    });
  }

  // 7. Seed Tasks
  const tasksSeed = [
    {
      code: "TASK-001",
      title: "Configure PostgreSQL Prisma Schema & Seed Script",
      description: "Define core Phase 0 data models, database-managed roles, and project records.",
      implementationNotes: "Using Prisma 7 with @prisma/adapter-pg and modular schema structure.",
      hierarchyType: "TASK" as const,
      status: "COMPLETED" as const,
      priority: "CRITICAL" as const,
      requirementId: reqMap["REQ-001"].id,
      assigneeId: engineer.id,
    },
    {
      code: "TASK-002",
      title: "Build Auth.js Credentials & OAuth-Ready Authentication",
      description: "Implement /login, session handling, password hashing, and RBAC permission helpers.",
      implementationNotes: "Supports Credentials immediately plus optional GitHub & Microsoft Entra ID env config.",
      hierarchyType: "TASK" as const,
      status: "COMPLETED" as const,
      priority: "CRITICAL" as const,
      requirementId: reqMap["REQ-001"].id,
      assigneeId: admin.id,
    },
    {
      code: "TASK-003",
      title: "Implement Overview Dashboard with Live DB Metrics",
      description: "Build /dashboard with real statistics, project activity, pending decisions, and quick actions.",
      hierarchyType: "TASK" as const,
      status: "COMPLETED" as const,
      priority: "HIGH" as const,
      dueDate: new Date("2027-01-20T00:00:00Z"),
      requirementId: reqMap["REQ-002"].id,
      assigneeId: engineer.id,
    },
    {
      code: "TASK-004",
      title: "Improve Project Workspace",
      description: "Improve project details, project documentation, and linked work item views.",
      hierarchyType: "TASK" as const,
      status: "IN_REVIEW" as const,
      priority: "HIGH" as const,
      dueDate: new Date("2027-01-25T00:00:00Z"),
      requirementId: reqMap["REQ-002"].id,
      assigneeId: engineer.id,
    },
    {
      code: "TASK-005",
      title: "Improve Project Release Views",
      description: "Improve project release tracking and status updates.",
      hierarchyType: "STORY" as const,
      status: "IN_PROGRESS" as const,
      priority: "HIGH" as const,
      dueDate: new Date("2027-02-02T00:00:00Z"),
      requirementId: reqMap["REQ-002"].id,
      assigneeId: engineer.id,
    },
    {
      code: "TASK-006",
      title: "Implement Tasks & Progress Kanban Board with Drag-and-Drop",
      description: "Support Backlog, Planned, In Progress, In Review, and Completed columns plus List view and task hierarchy.",
      hierarchyType: "STORY" as const,
      status: "IN_PROGRESS" as const,
      priority: "HIGH" as const,
      dueDate: new Date("2027-02-05T00:00:00Z"),
      requirementId: reqMap["REQ-002"].id,
      assigneeId: engineer.id,
    },
    {
      code: "TASK-007",
      title: "Design GitHub App & Webhook Ingestion Contract",
      description: "Specify webhook validation, event normalization, and repository mapping schema for R2.",
      hierarchyType: "STORY" as const,
      status: "PLANNED" as const,
      priority: "MEDIUM" as const,
      dueDate: new Date("2027-02-15T00:00:00Z"),
      requirementId: reqMap["REQ-003"].id,
      assigneeId: pm.id,
    },
    {
      code: "TASK-008",
      title: "Define MOM Template & Teams Notification Rules Schema",
      description: "Model recurring meeting templates, action items, and project-to-Teams-channel bindings.",
      hierarchyType: "TASK" as const,
      status: "PLANNED" as const,
      priority: "MEDIUM" as const,
      dueDate: new Date("2027-02-22T00:00:00Z"),
      assigneeId: pm.id,
    },
    {
      code: "TASK-009",
      title: "Evaluate pgvector Chunking Strategy for Project Knowledge",
      description: "Benchmark semantic + metadata hybrid retrieval across code, schema, and Markdown docs.",
      hierarchyType: "EPIC" as const,
      status: "BACKLOG" as const,
      priority: "MEDIUM" as const,
      requirementId: reqMap["REQ-004"].id,
      assigneeId: admin.id,
    },
    {
      code: "TASK-010",
      title: "Specify Playwright & Security Scanner Artifact Schema",
      description: "Define report format for Playwright failures, Semgrep, Trivy, Gitleaks, and OSV Scanner outputs.",
      hierarchyType: "TASK" as const,
      status: "BACKLOG" as const,
      priority: "LOW" as const,
      assigneeId: engineer.id,
    },
  ];

  for (const task of tasksSeed) {
    await prisma.task.upsert({
      where: { code: task.code },
      update: task,
      create: task,
    });
  }

  // 8. Seed Decisions (including pending decisions for Dashboard)
  const decisionsSeed = [
    {
      code: "DEC-001",
      title: "Use Next.js Server-Side Architecture for Phase 0 Before Extracting NestJS",
      topic: "Phase 0 Backend Architecture",
      description:
        "Decide whether to deploy a separate NestJS backend service in Phase 0 or consolidate server-side logic in Next.js App Router with clean service boundaries.",
      proposedSolution:
        "Use Next.js Server Components, Server Actions, and Route Handlers backed by a clean domain/data access layer in Phase 0, keeping NestJS extraction straightforward in R1/R2.",
      alternativesConsidered:
        "1. Immediate dual-repo NestJS + Next.js deployment.\n2. Next.js modular monolith first, NestJS worker/API split later.",
      reasoning:
        "Avoids premature operational overhead during Phase 0 while preserving clean service contracts.",
      finalDecision: "Approved Next.js modular server architecture for Phase 0.",
      status: "APPROVED" as const,
      decisionDate: new Date("2026-12-18T00:00:00Z"),
      ownerId: admin.id,
    },
    {
      code: "DEC-002",
      title: "Select Primary AI Provider Strategy (OpenAI vs. AWS Bedrock)",
      topic: "AI Layer Provider Abstraction",
      description:
        "Determine primary LLM provider and fallback routing for Module C requirement analysis and Module D test failure triage.",
      proposedSolution:
        "Implement a provider-independent AI gateway supporting AWS Bedrock (Claude) for codebase reasoning and OpenAI for structured JSON extraction.",
      alternativesConsidered:
        "Single-vendor lock-in to OpenAI API vs. AWS Bedrock-only vs. Dual-provider abstraction.",
      reasoning:
        "Allows optimizing cost, latency, and data residency requirements across tasks.",
      status: "UNDER_DISCUSSION" as const,
      decisionDate: new Date("2026-12-18T00:00:00Z"),
      requirementId: reqMap["REQ-004"].id,
      ownerId: admin.id,
    },
    {
      code: "DEC-003",
      title: "Standardize Release Note Approval Policy for Staging vs Production",
      topic: "Release Governance",
      description:
        "Confirm whether Development and Staging release notes can auto-post to Teams while Production release notes require explicit PM/Lead sign-off.",
      proposedSolution:
        "Auto-post Development summaries; require manual approval for Staging and Production release notes.",
      alternativesConsidered:
        "Require manual approval for all environments vs. environment-tiered approval.",
      reasoning:
        "Balances rapid feedback in dev with strict governance for customer-facing production releases.",
      status: "PROPOSED" as const,
      decisionDate: new Date("2026-12-18T00:00:00Z"),
      requirementId: reqMap["REQ-003"].id,
      ownerId: pm.id,
    },
  ];

  for (const dec of decisionsSeed) {
    await prisma.decision.upsert({
      where: { code: dec.code },
      update: dec,
      create: dec,
    });
  }

  // 9. Seed Initial Operational Project (Engineering Operations Platform)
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

  // 9b. Seed Engineering Workflows (idempotent by title)
  const workflowsSeed = [
    {
      title: "Pull Request Review Flow",
      description: "Standard path from feature branch PR to merged code.",
      responsibleParties: "Developer, Peer Reviewer, Tech Lead",
      status: "ACTIVE" as const,
      ownerId: engineer.id,
      steps: [
        { title: "Open PR & run CI checks", owner: "Developer", note: "" },
        { title: "Security & lint scan", owner: "CI", note: "" },
        { title: "Peer code review", owner: "Reviewer", note: "" },
        { title: "Squash & merge to main", owner: "Tech Lead", note: "" },
      ],
    },
    {
      title: "Release & Staging Promotion",
      description: "Compile merged PRs into release notes with PM sign-off.",
      responsibleParties: "Release Manager, PM, DevOps",
      status: "ACTIVE" as const,
      ownerId: pm.id,
      steps: [
        { title: "Tag release candidate", owner: "DevOps", note: "" },
        { title: "Generate release notes", owner: "System", note: "" },
        { title: "PM review & approval", owner: "PM", note: "" },
        { title: "Notify Teams & email", owner: "System", note: "" },
      ],
    },
    {
      title: "QA Handover Process",
      description: "Triggered when a work item moves to Ready for QA.",
      responsibleParties: "Developer, QA Engineer",
      status: "ACTIVE" as const,
      ownerId: engineer.id,
      steps: [
        { title: "Move ticket to Ready for QA", owner: "Developer", note: "" },
        { title: "Run Playwright & API suites", owner: "QA Runner", note: "" },
        { title: "Triage failures & logs", owner: "QA", note: "" },
        { title: "Sign off release readiness", owner: "QA Lead", note: "" },
      ],
    },
    {
      title: "MOM Distribution Flow",
      description: "Capture meeting decisions and distribute action items.",
      responsibleParties: "PM, Engineering Team",
      status: "UNDER_REVIEW" as const,
      ownerId: pm.id,
      steps: [
        { title: "Record meeting summary", owner: "PM", note: "" },
        { title: "Assign action items", owner: "PM", note: "" },
        { title: "Send email & Teams post", owner: "System", note: "" },
      ],
    },
  ];

  for (const wf of workflowsSeed) {
    const existing = await prisma.workflowProcess.findFirst({
      where: { title: wf.title },
    });
    if (!existing) {
      await prisma.workflowProcess.create({ data: wf });
    }
  }

  // 9c. Projects start clean — repositories and Azure Boards are linked through Projects.

  // 10. Seed Activity Timeline (only if empty)
  const existingActivities = await prisma.activityLog.count();
  if (existingActivities === 0) {
    await prisma.activityLog.createMany({
      data: [
        {
          action: "DECISION_RECORDED",
          entityType: "Decision",
          entityId: "DEC-001",
          entityTitle: "DEC-001: Next.js Server-Side Architecture for Phase 0",
          summary: "Approved modular monolith architecture in Next.js App Router for Phase 0.",
          actorId: admin.id,
        },
        {
          action: "REQUIREMENT_CREATED",
          entityType: "Requirement",
          entityId: reqMap["REQ-003"].id,
          entityTitle: "REQ-003: Human Approval Gate for Release Note Publishing",
          summary: "Proposed release governance requirement for Module B.",
          actorId: pm.id,
        },
        {
          action: "TASK_CREATED",
          entityType: "Task",
          entityId: "TASK-004",
          entityTitle: "TASK-004: Improve Project Workspace",
          summary: "Started implementation of project workspace improvements.",
          actorId: engineer.id,
        },
      ],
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
