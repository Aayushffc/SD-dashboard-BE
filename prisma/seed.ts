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
    { key: "module:write", module: "modules", description: "Create and edit modules and submodules." },
    { key: "module:delete", module: "modules", description: "Delete modules and submodules." },
    { key: "requirement:write", module: "requirements", description: "Create and edit requirements." },
    { key: "task:write", module: "tasks", description: "Create and edit tasks." },
    { key: "decision:write", module: "decisions", description: "Record and edit decisions." },
    { key: "documentation:write", module: "documentation", description: "Create and edit documentation." },
    { key: "roadmap:write", module: "roadmap", description: "Create and edit roadmap releases and milestones." },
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

  const systemRolesSeed = [
    {
      name: "Admin",
      description: "Full platform access including user and role management.",
      permissions: Object.keys(permissionMap),
    },
    {
      name: "Project Manager",
      description: "Manage roadmap, requirements, tasks, decisions, and documentation.",
      permissions: [
        "workspace:read",
        "module:write",
        "requirement:write",
        "task:write",
        "decision:write",
        "documentation:write",
        "roadmap:write",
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
      description: "Contribute to modules, requirements, tasks, decisions, and documentation.",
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
      responsibilities: "Reviewing roadmap progress, release readiness, and engineering insights.",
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

  // 3. Seed Roadmap Releases (R1 - R5)
  const releasesData = [
    {
      code: "R1",
      name: "R1 – Platform Foundation",
      description:
        "Authentication, workspace foundation, project and module management, basic documentation, requirements and tasks, activity history, and integration foundation.",
      status: "IN_PROGRESS" as const,
      targetDate: new Date("2027-02-15T00:00:00Z"),
      sortOrder: 1,
    },
    {
      code: "R2",
      name: "R2 – Workflow Automation and Repository Management",
      description:
        "GitHub/GitLab integration, pull request monitoring, MOM automation, email automation, Teams notifications, automated release notes, and scheduled workflows.",
      status: "PLANNED" as const,
      targetDate: new Date("2027-04-30T00:00:00Z"),
      sortOrder: 2,
    },
    {
      code: "R3",
      name: "R3 – AI Project Intelligence",
      description:
        "Project knowledge indexing, project-specific AI, requirement analysis, duplicate detection, requirement breakdown, AI task generation, and Azure Boards integration.",
      status: "PLANNED" as const,
      targetDate: new Date("2027-07-15T00:00:00Z"),
      sortOrder: 3,
    },
    {
      code: "R4",
      name: "R4 – AI QA and Testing Automation",
      description:
        "Automated testing infrastructure, API testing, web testing, ticket-driven test execution, QA reporting, and security scanning integration.",
      status: "PLANNED" as const,
      targetDate: new Date("2027-09-30T00:00:00Z"),
      sortOrder: 4,
    },
    {
      code: "R5",
      name: "R5 – Advanced Engineering Intelligence",
      description:
        "AI-assisted exploratory testing, advanced regression testing, engineering insights, AI PR reviews, deployment monitoring, and incident management.",
      status: "PLANNED" as const,
      targetDate: new Date("2027-12-15T00:00:00Z"),
      sortOrder: 5,
    },
  ];

  const releases: Record<string, { id: string }> = {};
  for (const r of releasesData) {
    releases[r.code] = await prisma.release.upsert({
      where: { code: r.code },
      update: r,
      create: r,
    });
  }

  // 4. Seed Milestones across all releases R1–R5 (idempotent by releaseId + title)
  const milestonesSeed = [
    // R1 – Platform Foundation
    {
      releaseId: releases.R1.id,
      title: "Phase 0 Auth, RBAC & Persistent Shell",
      description:
        "Auth.js authentication, role-based access control, PostgreSQL schema, and core workspace layout.",
      status: "COMPLETED" as const,
      targetDate: new Date("2027-01-10T00:00:00Z"),
      completedAt: new Date("2026-12-18T00:00:00Z"),
      sortOrder: 1,
    },
    {
      releaseId: releases.R1.id,
      title: "Platform Module Catalogue & Detail Workspaces",
      description:
        "Interactive catalogue of all 6 platform modules, submodule management, and technical specs.",
      status: "COMPLETED" as const,
      targetDate: new Date("2027-01-25T00:00:00Z"),
      completedAt: new Date("2026-12-18T00:00:00Z"),
      sortOrder: 2,
    },
    {
      releaseId: releases.R1.id,
      title: "Roadmap & Kanban Task Tracking Workspace",
      description:
        "Interactive release roadmap (R1–R5), milestone management, and list/Kanban task progress.",
      status: "IN_PROGRESS" as const,
      targetDate: new Date("2027-02-05T00:00:00Z"),
      sortOrder: 3,
    },
    {
      releaseId: releases.R1.id,
      title: "Requirements, Documentation & Decision Log",
      description:
        "Full CRUD requirements, Markdown documentation revisions, ideas, team ownership, and decision records.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-02-15T00:00:00Z"),
      sortOrder: 4,
    },
    // R2 – Workflow Automation & Repository Management
    {
      releaseId: releases.R2.id,
      title: "GitHub/GitLab Webhook & PR Sync",
      description:
        "Connect repositories and ingest pull request, branch, and commit events into project workspaces.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-03-20T00:00:00Z"),
      sortOrder: 1,
    },
    {
      releaseId: releases.R2.id,
      title: "Automated Release Notes & Approval Gate",
      description:
        "Generate structured Dev/Staging/Prod release notes from merged PRs with manual review before publishing.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-04-10T00:00:00Z"),
      sortOrder: 2,
    },
    {
      releaseId: releases.R2.id,
      title: "MOM Automation, Email & Teams Delivery",
      description:
        "Create meeting minutes, track action items, and automate email & Microsoft Teams notifications.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-04-30T00:00:00Z"),
      sortOrder: 3,
    },
    // R3 – AI Project Intelligence
    {
      releaseId: releases.R3.id,
      title: "Project Knowledge Base & Repo/Doc Indexing",
      description:
        "Index codebase structure, database schemas, API docs, and technical decisions per project.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-05-30T00:00:00Z"),
      sortOrder: 1,
    },
    {
      releaseId: releases.R3.id,
      title: "Natural-Language Requirement Analysis & Duplicate Check",
      description:
        "Analyze new requirements against project architecture and flag conflicting or duplicate work.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-06-25T00:00:00Z"),
      sortOrder: 2,
    },
    {
      releaseId: releases.R3.id,
      title: "AI Task Breakdown & Azure Boards Sync",
      description:
        "Generate Epics, Features, Stories, and Tasks with mandatory human approval before syncing to Azure Boards.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-07-15T00:00:00Z"),
      sortOrder: 3,
    },
    // R4 – AI QA & Testing Automation
    {
      releaseId: releases.R4.id,
      title: "Ticket-Driven QA Orchestrator (Ready for QA)",
      description:
        "Listen for Azure Boards Ready for QA events and dispatch matching project test suites.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-08-20T00:00:00Z"),
      sortOrder: 1,
    },
    {
      releaseId: releases.R4.id,
      title: "Playwright Web & Backend API Automation",
      description:
        "Integrate existing Playwright, unit/integration, and API test suites with centralized QA reporting.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-09-10T00:00:00Z"),
      sortOrder: 2,
    },
    {
      releaseId: releases.R4.id,
      title: "Security Scan Aggregation (Semgrep, Trivy, Gitleaks, OSV)",
      description:
        "Collect vulnerability and secret scan results per repository and release with human QA sign-off.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-09-30T00:00:00Z"),
      sortOrder: 3,
    },
    // R5 – Advanced Engineering Intelligence
    {
      releaseId: releases.R5.id,
      title: "AI Exploratory & Regression Testing",
      description:
        "AI-assisted test scenario generation, regression risk scoring, and failure root-cause explanations.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-10-30T00:00:00Z"),
      sortOrder: 1,
    },
    {
      releaseId: releases.R5.id,
      title: "Engineering Health Reports & Process Insights",
      description:
        "PR turnaround, release cadence, QA stability trends, and bottleneck detection without individual surveillance.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-11-25T00:00:00Z"),
      sortOrder: 2,
    },
    {
      releaseId: releases.R5.id,
      title: "AI PR Reviews & Deployment Monitoring",
      description:
        "Change impact analysis, pre-release risk detection, and deployment/incident tracking.",
      status: "NOT_STARTED" as const,
      targetDate: new Date("2027-12-15T00:00:00Z"),
      sortOrder: 3,
    },
  ];

  const milestoneMap: Record<string, string> = {};
  for (const ms of milestonesSeed) {
    const existing = await prisma.milestone.findFirst({
      where: { releaseId: ms.releaseId, title: ms.title },
    });
    if (existing) {
      const updated = await prisma.milestone.update({
        where: { id: existing.id },
        data: ms,
      });
      milestoneMap[ms.title] = updated.id;
    } else {
      const created = await prisma.milestone.create({ data: ms });
      milestoneMap[ms.title] = created.id;
    }
  }

  const milestoneCoreWorkspaceId = milestoneMap["Phase 0 Auth, RBAC & Persistent Shell"];
  const milestoneModuleCatalogueId = milestoneMap["Platform Module Catalogue & Detail Workspaces"];
  const milestoneRoadmapTasksId = milestoneMap["Roadmap & Kanban Task Tracking Workspace"];

  // 5. Seed the 6 Core Platform Modules & all Submodules
  const modulesSeed = [
    {
      code: "MOD-A",
      slug: "workflow-automation-engine",
      name: "Workflow Automation Engine",
      shortDescription: "Centralized automation for MOMs, email updates, Microsoft Teams notifications, and scheduled engineering jobs.",
      description:
        "A centralized system for automating repetitive engineering and communication workflows across meetings, email distributions, Teams channels, and recurring operational schedules.",
      purpose: "Automate repetitive engineering workflows and communication activities.",
      objectives:
        "- Eliminate manual MOM distribution and status chasing\n- Route engineering notifications consistently to Teams and email\n- Provide reliable scheduled reporting and configurable workflow rules",
      status: "PLANNED" as const,
      priority: "HIGH" as const,
      progress: 15,
      sortOrder: 1,
      ownerId: pm.id,
      releaseId: releases.R2.id,
      architectureNotes:
        "Event-driven worker pipeline backed by Redis + BullMQ in R2, using idempotent job keys and Microsoft Graph / SMTP connectors.",
      technicalConsiderations:
        "Requires retry policies, dead-letter tracking, rate-limit handling for Graph API, and opt-in notification rules per project.",
      dependenciesNote: "Depends on R1 Authentication, Project Registry, and Activity Event Bus.",
      integrationRequirements: "Microsoft Graph API, Microsoft Teams Incoming Webhooks / Bot, Transactional Email (SES/SMTP).",
      implementationNotes: "Phase 0 captures workflow documentation and target specs before engine execution begins in R2.",
      functionalities: [
        {
          name: "MOM Distribution Pipeline",
          description: "Capture meeting summaries and action items, then distribute via email and Teams.",
          expectedOutcome: "Zero manual copy-pasting after engineering syncs.",
          status: "Planned",
        },
        {
          name: "Configurable Notification Rules",
          description: "Route PR merges, release approvals, and QA alerts to mapped Teams channels.",
          expectedOutcome: "Timely, low-noise project awareness.",
          status: "Planned",
        },
        {
          name: "Scheduled Engineering Summaries",
          description: "Run daily, weekly, and monthly summary digests and blocker reminders.",
          expectedOutcome: "Consistent cadence without manual status compilation.",
          status: "Proposed",
        },
      ],
      submodules: [
        { name: "MOM Automation", description: "Create meeting records, track action items, and distribute MOMs via email and Teams.", status: "PLANNED" as const, priority: "HIGH" as const, progress: 10 },
        { name: "Email Automation", description: "Predefined templates, configurable distribution lists, and automated approval reminders.", status: "PLANNED" as const, priority: "MEDIUM" as const, progress: 10 },
        { name: "Microsoft Teams Notifications", description: "Map Teams channels to projects and post PR, release, QA, and deployment updates.", status: "PLANNED" as const, priority: "HIGH" as const, progress: 20 },
        { name: "Scheduled Workflows", description: "Recurring jobs for daily/weekly engineering summaries and pending review reminders.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 0 },
        { name: "Workflow Builder", description: "Configurable trigger-condition-action workflow interface.", status: "PROPOSED" as const, priority: "LOW" as const, progress: 0 },
        { name: "Notification Management", description: "Delivery logs, retry handling, and user/channel subscription preferences.", status: "PLANNED" as const, priority: "MEDIUM" as const, progress: 15 },
      ],
    },
    {
      code: "MOD-B",
      slug: "repository-and-release-management",
      name: "Repository and Release Management",
      shortDescription: "Monitor GitHub/GitLab repositories, pull requests, branches, and generate structured release notes.",
      description:
        "A centralized interface for connecting GitHub and GitLab repositories to projects, tracking pull request review velocity, and generating environment-specific release notes from real merge history.",
      purpose: "Centralize repository activity, pull request monitoring, and release management.",
      objectives:
        "- Connect multi-repo projects in one place\n- Surface open and pending PR reviews\n- Automate Development, Staging, and Production release notes with approval gates",
      status: "PLANNED" as const,
      priority: "HIGH" as const,
      progress: 20,
      sortOrder: 2,
      ownerId: engineer.id,
      releaseId: releases.R2.id,
      architectureNotes:
        "Webhook ingestion endpoints with HMAC signature validation, normalizing GitHub and GitLab payloads into unified repository events.",
      technicalConsiderations:
        "Handle out-of-order webhooks, token rotation via GitHub Apps, and pagination for historical commit syncs.",
      dependenciesNote: "Depends on R1 Project Foundation and Workflow Automation (MOD-A) for release publishing.",
      integrationRequirements: "GitHub Apps / REST & GraphQL APIs, GitLab REST APIs.",
      implementationNotes: "Manual review and human approval gate required before publishing release notes externally.",
      functionalities: [
        {
          name: "Multi-Provider Repository Sync",
          description: "Associate multiple GitHub/GitLab repositories with a single logical project.",
          expectedOutcome: "Unified visibility across backend, frontend, and infra repos.",
          status: "Planned",
        },
        {
          name: "Automated Release Note Generation",
          description: "Compile merged PRs, target branches, and linked tickets into Dev/Staging/Prod release notes.",
          expectedOutcome: "Accurate release communication derived directly from source history.",
          status: "Planned",
        },
      ],
      submodules: [
        { name: "Repository Integration", description: "Connect GitHub and GitLab repositories via secure app installations and webhooks.", status: "PLANNED" as const, priority: "HIGH" as const, progress: 25 },
        { name: "Pull Request Monitoring", description: "Track open, merged, and closed PRs, pending reviews, and linked requirements.", status: "PLANNED" as const, priority: "HIGH" as const, progress: 20 },
        { name: "Branch and Commit Monitoring", description: "Monitor active branches, merge targets, and commit activity across environments.", status: "PLANNED" as const, priority: "MEDIUM" as const, progress: 15 },
        { name: "Automated Release Notes", description: "Generate structured release notes per environment from merged PRs and tickets.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 10 },
        { name: "Release History", description: "Maintain auditable release history and environment promotion records.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 10 },
        { name: "Release Notifications", description: "Publish approved release notes to Microsoft Teams and email distribution lists.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 0 },
      ],
    },
    {
      code: "MOD-C",
      slug: "ai-project-intelligence",
      name: "AI Project Intelligence and Requirement Management",
      shortDescription: "Project-aware AI that understands codebase, schemas, and docs to analyze requirements and draft tasks.",
      description:
        "An AI intelligence layer grounded in each project's repository structure, database schemas, architecture docs, Azure Boards work items, and past decisions—supporting requirement analysis, duplicate detection, and structured work-item generation.",
      purpose:
        "Build project-specific AI capabilities that understand source code, documentation, architecture, and requirements.",
      objectives:
        "- Maintain isolated, context-rich knowledge per project\n- Analyze natural-language requirements against actual architecture\n- Generate structured work items with mandatory human approval before Azure Boards sync",
      status: "PROPOSED" as const,
      priority: "CRITICAL" as const,
      progress: 10,
      sortOrder: 3,
      ownerId: admin.id,
      releaseId: releases.R3.id,
      architectureNotes:
        "Provider-independent AI abstraction (OpenAI / AWS Bedrock) combining pgvector semantic retrieval with live structured queries against Postgres and SCM metadata.",
      technicalConsiderations:
        "Strict tenant/project isolation in vector retrieval, prompt audit logging, hallucination safeguards, and human-in-the-loop Azure Boards write gates.",
      dependenciesNote: "Requires R1 Foundation, R2 Repository Indexing inputs, and Documentation Repository.",
      integrationRequirements: "OpenAI API / AWS Bedrock, pgvector, Azure DevOps REST APIs.",
      implementationNotes: "Never auto-create or overwrite Azure Boards work items without authorized human sign-off.",
      functionalities: [
        {
          name: "Natural-Language Requirement Analysis",
          description: "Identify affected modules, schema impacts, assumptions, and conflicts from plain-English requirements.",
          expectedOutcome: "Technically grounded implementation plans in minutes.",
          status: "Proposed",
        },
        {
          name: "Structured Work Item Breakdown",
          description: "Draft Epics, Features, Stories, and layer-specific Tasks with acceptance criteria for review.",
          expectedOutcome: "Higher-quality backlog items aligned with project architecture.",
          status: "Proposed",
        },
      ],
      submodules: [
        { name: "Project Knowledge Base", description: "Centralized contextual store per project combining architecture, schemas, and decisions.", status: "PROPOSED" as const, priority: "CRITICAL" as const, progress: 15 },
        { name: "Repository Indexing", description: "Incremental indexing of source structure, endpoints, and schema files.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 10 },
        { name: "Documentation Indexing", description: "Chunk and index technical specs, API docs, and ADRs for hybrid retrieval.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 10 },
        { name: "Requirement Analysis", description: "Analyze impact, dependencies, missing details, and implementation approach.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 5 },
        { name: "Duplicate Requirement Detection", description: "Detect overlapping or conflicting requirements before engineering starts.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 0 },
        { name: "AI Task Generation", description: "Generate structured Backend, Frontend, DB, Infra, QA, and Docs tasks.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 5 },
        { name: "Azure Boards Integration", description: "Bi-directional sync with human review and authorization before work-item creation.", status: "PLANNED" as const, priority: "HIGH" as const, progress: 10 },
      ],
    },
    {
      code: "MOD-D",
      slug: "ai-qa-and-automated-testing",
      name: "AI QA and Automated Testing",
      shortDescription: "Ticket-driven test orchestration, Playwright/API/mobile runners, AI failure analysis, and security scan aggregation.",
      description:
        "A centralized QA automation and security reporting system triggered by ticket lifecycle events, reusing existing project test suites while adding AI-assisted test generation, failure triage, and human QA sign-off.",
      purpose: "Automate testing workflows and centralize QA and security reporting.",
      objectives:
        "- Trigger test suites automatically when Azure Boards tickets move to Ready for QA\n- Reuse Playwright, API, unit, Appium/Maestro, and k6 suites\n- Centralize Semgrep, Trivy, Gitleaks, and OSV Scanner findings with explicit human QA verification",
      status: "PROPOSED" as const,
      priority: "HIGH" as const,
      progress: 5,
      sortOrder: 4,
      ownerId: engineer.id,
      releaseId: releases.R4.id,
      architectureNotes:
        "Asynchronous runner orchestration via BullMQ workers dispatching containerized test jobs and storing artifacts (logs/screenshots) via the StorageAdapter (S3 in R4).",
      technicalConsiderations:
        "Clearly separate automated test outputs, AI observations, and human QA approval status.",
      dependenciesNote: "Depends on Azure Boards webhooks (R3) and S3 artifact storage.",
      integrationRequirements: "Playwright, k6, Appium/Maestro, Semgrep, Trivy, Gitleaks, OSV Scanner.",
      implementationNotes: "AI observations must never bypass human QA approval for release readiness.",
      functionalities: [
        {
          name: "Ticket-Driven QA Execution",
          description: "Listen for Ready for QA ticket transitions and trigger matching project test pipelines.",
          expectedOutcome: "Consistent, zero-delay regression feedback.",
          status: "Proposed",
        },
        {
          name: "Centralized Security Findings",
          description: "Aggregate SAST, container, secret, and dependency scan results per release.",
          expectedOutcome: "Single security posture view prior to release.",
          status: "Proposed",
        },
      ],
      submodules: [
        { name: "Ticket-Driven QA", description: "Event-triggered test execution when tickets enter Ready for QA.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 5 },
        { name: "Automated Web Testing", description: "Playwright browser test orchestration and failure artifact capture.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 5 },
        { name: "API Testing", description: "Automated backend endpoint and contract verification suites.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 5 },
        { name: "Mobile Testing", description: "Appium / Maestro mobile automation integration.", status: "PROPOSED" as const, priority: "LOW" as const, progress: 0 },
        { name: "Regression Testing", description: "Scheduled and pre-release regression suite execution and trend tracking.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 0 },
        { name: "AI-Assisted Test Case Generation", description: "Derive test scenarios, edge cases, and failure explanations from acceptance criteria.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 0 },
        { name: "Security Scanning", description: "Normalize findings from Semgrep, Trivy, Gitleaks, and OSV Scanner.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 5 },
        { name: "QA Reporting", description: "Structured reports with logs, screenshots, severity, and human approval tracking.", status: "PROPOSED" as const, priority: "HIGH" as const, progress: 5 },
      ],
    },
    {
      code: "MOD-E",
      slug: "central-project-management-dashboard",
      name: "Central Project Management Dashboard",
      shortDescription: "Unified operational workspace per project combining docs, requirements, repos, releases, QA, and timelines.",
      description:
        "The central operational interface bringing all platform modules together into dedicated project workspaces, development monitoring, QA/security visibility, and unified activity timelines.",
      purpose: "Provide a centralized view of all projects, development activities, and operational information.",
      objectives:
        "- Eliminate context-switching across disconnected engineering tools\n- Provide per-project workspaces with architecture, docs, tasks, and releases\n- Surface live activity timelines and blockers",
      status: "IN_PROGRESS" as const,
      priority: "CRITICAL" as const,
      progress: 40,
      sortOrder: 5,
      ownerId: admin.id,
      releaseId: releases.R1.id,
      architectureNotes:
        "Built in Next.js App Router with Server Components and modular data access boundaries ready for future NestJS API extraction.",
      technicalConsiderations:
        "Keep navigation clean and fast; avoid decorative clutter; enforce project-level RBAC.",
      dependenciesNote: "Phase 0 Hub establishes the core dashboard shell and navigation patterns.",
      integrationRequirements: "Internal PostgreSQL data in Phase 0; live tool feeds in R1–R4.",
      implementationNotes: "Currently being built as the foundation of Phase 0.",
      functionalities: [
        {
          name: "Phase 0 Operations Hub",
          description: "Workspace overview, module catalogue, roadmap, requirements, tasks, docs, and decisions.",
          expectedOutcome: "Single source of truth for building the platform itself.",
          status: "In Progress",
        },
        {
          name: "Unified Activity Timeline",
          description: "Chronological feed across module updates, requirements, tasks, docs, and decisions.",
          expectedOutcome: "Immediate situational awareness for the entire team.",
          status: "In Progress",
        },
      ],
      submodules: [
        { name: "Project Overview", description: "Portfolio listing showing status, phase, blockers, and recent activity.", status: "IN_PROGRESS" as const, priority: "CRITICAL" as const, progress: 55 },
        { name: "Project Workspace", description: "Dedicated project view uniting stack, architecture, repos, docs, and tasks.", status: "IN_PROGRESS" as const, priority: "HIGH" as const, progress: 45 },
        { name: "Repository Overview", description: "Aggregated branch, commit, and PR health per project.", status: "PLANNED" as const, priority: "HIGH" as const, progress: 15 },
        { name: "Requirements and Tasks", description: "Requirement traceability and internal/Azure Boards task progress.", status: "IN_PROGRESS" as const, priority: "HIGH" as const, progress: 50 },
        { name: "Release Monitoring", description: "Track releases across Dev, Staging, and Production.", status: "PLANNED" as const, priority: "MEDIUM" as const, progress: 20 },
        { name: "QA Monitoring", description: "Recent test runs, failure rates, and pending QA verifications.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 5 },
        { name: "Security Monitoring", description: "Open vulnerabilities and scan compliance summaries.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 5 },
        { name: "Activity Timeline", description: "Cross-module audit and activity feed.", status: "IN_PROGRESS" as const, priority: "HIGH" as const, progress: 60 },
      ],
    },
    {
      code: "MOD-F",
      slug: "engineering-reports-and-insights",
      name: "Engineering Reports and Insights",
      shortDescription: "Project health, PR turnaround, QA/security trends, workflow reliability, and AI process bottleneck insights.",
      description:
        "A reporting and analytics layer focused on project health, delivery flow, QA stability, security posture, and workflow reliability—designed strictly for process improvement rather than individual developer surveillance.",
      purpose: "Provide engineering-level reporting, operational visibility, and actionable insights.",
      objectives:
        "- Measure system health, PR turnaround, release cadence, and QA failure trends\n- Surface recurring bottlenecks and missing documentation\n- Protect engineering trust by avoiding individual productivity scoring",
      status: "PROPOSED" as const,
      priority: "MEDIUM" as const,
      progress: 5,
      sortOrder: 6,
      ownerId: pm.id,
      releaseId: releases.R5.id,
      architectureNotes:
        "Aggregated read models over ActivityLog, PR metrics, QA runs, and workflow execution history.",
      technicalConsiderations:
        "Enforce team/project-level aggregation; never compute individual developer surveillance scores.",
      dependenciesNote: "Depends on historical event data from R1–R4.",
      integrationRequirements: "Internal metrics warehouse + AI summarization layer in R5.",
      implementationNotes: "Scope documented in Phase 0; implementation scheduled for R5.",
      functionalities: [
        {
          name: "Project & Delivery Health Reports",
          description: "Track requirement completion, blockers, PR review latency, and release frequency.",
          expectedOutcome: "Objective visibility into delivery bottlenecks.",
          status: "Proposed",
        },
        {
          name: "AI Process Insights",
          description: "Identify repeated QA regressions, security hotspots, and documentation gaps.",
          expectedOutcome: "Proactive continuous improvement recommendations.",
          status: "Proposed",
        },
      ],
      submodules: [
        { name: "Project Health Reports", description: "Status, requirement completion, open blockers, and release cadence.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 5 },
        { name: "Development Reports", description: "PR turnaround time, pending reviews, and merge trends.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 5 },
        { name: "PR Analytics", description: "Review bottlenecks and cycle-time breakdowns.", status: "PROPOSED" as const, priority: "LOW" as const, progress: 0 },
        { name: "Release Analytics", description: "Release frequency and rollback/hotfix tracking.", status: "PROPOSED" as const, priority: "LOW" as const, progress: 0 },
        { name: "QA Analytics", description: "Test execution stability, failure trends, and regression patterns.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 0 },
        { name: "Security Reports", description: "Open findings by severity and remediation velocity.", status: "PROPOSED" as const, priority: "MEDIUM" as const, progress: 0 },
        { name: "Workflow Reports", description: "Automation execution history, failures, and notification delivery.", status: "PROPOSED" as const, priority: "LOW" as const, progress: 0 },
        { name: "AI Engineering Insights", description: "AI-surfaced systemic bottlenecks and process improvement opportunities.", status: "PROPOSED" as const, priority: "LOW" as const, progress: 0 },
      ],
    },
  ];

  const moduleMap: Record<string, { id: string; name: string }> = {};
  for (const mod of modulesSeed) {
    const { submodules, ...moduleFields } = mod;
    const saved = await prisma.platformModule.upsert({
      where: { code: mod.code },
      update: moduleFields,
      create: moduleFields,
    });
    moduleMap[mod.code] = { id: saved.id, name: saved.name };

    const existingSubs = await prisma.submodule.count({ where: { moduleId: saved.id } });
    if (existingSubs === 0) {
      await prisma.submodule.createMany({
        data: submodules.map((s, idx) => ({
          ...s,
          moduleId: saved.id,
          sortOrder: idx + 1,
        })),
      });
    }
  }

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
      moduleId: moduleMap["MOD-E"].id,
      ownerId: admin.id,
    },
    {
      code: "REQ-002",
      title: "Interactive Platform Module & Submodule Catalogue",
      description:
        "Maintain searchable, filterable catalogue of all platform modules with dedicated detail pages and inline submodule management.",
      type: "FUNCTIONAL" as const,
      status: "IN_PROGRESS" as const,
      priority: "HIGH" as const,
      acceptanceCriteria:
        "- Filter by status and priority\n- Search by name or description\n- Add, edit, and remove submodules on /modules/[id]",
      dependenciesNote: "PostgreSQL PlatformModule and Submodule tables.",
      moduleId: moduleMap["MOD-E"].id,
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
      dependenciesNote: "MOD-A Teams Notifications and MOD-B Release Notes.",
      moduleId: moduleMap["MOD-B"].id,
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
      dependenciesNote: "MOD-C Project Knowledge Base.",
      moduleId: moduleMap["MOD-C"].id,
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
      description: "Define core Phase 0 data models and seed initial modules, releases, team roles, and sample records.",
      implementationNotes: "Using Prisma 7 with @prisma/adapter-pg and modular schema structure.",
      hierarchyType: "TASK" as const,
      status: "COMPLETED" as const,
      priority: "CRITICAL" as const,
      moduleId: moduleMap["MOD-E"].id,
      requirementId: reqMap["REQ-001"].id,
      milestoneId: milestoneCoreWorkspaceId,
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
      moduleId: moduleMap["MOD-E"].id,
      requirementId: reqMap["REQ-001"].id,
      milestoneId: milestoneCoreWorkspaceId,
      assigneeId: admin.id,
    },
    {
      code: "TASK-003",
      title: "Implement Overview Dashboard with Live DB Metrics",
      description: "Build /dashboard with real statistics, calculated roadmap progress, module overview, pending decisions, and quick actions.",
      hierarchyType: "TASK" as const,
      status: "COMPLETED" as const,
      priority: "HIGH" as const,
      dueDate: new Date("2027-01-20T00:00:00Z"),
      moduleId: moduleMap["MOD-E"].id,
      requirementId: reqMap["REQ-002"].id,
      milestoneId: milestoneModuleCatalogueId,
      assigneeId: engineer.id,
    },
    {
      code: "TASK-004",
      title: "Build Platform Modules Catalogue & Detail Workspace",
      description: "Implement /modules and /modules/[id] with search, filters, inline editing, and submodule CRUD.",
      hierarchyType: "TASK" as const,
      status: "IN_REVIEW" as const,
      priority: "HIGH" as const,
      dueDate: new Date("2027-01-25T00:00:00Z"),
      moduleId: moduleMap["MOD-E"].id,
      requirementId: reqMap["REQ-002"].id,
      milestoneId: milestoneModuleCatalogueId,
      assigneeId: engineer.id,
    },
    {
      code: "TASK-005",
      title: "Build Roadmap & Releases Timeline and List Views",
      description: "Implement /roadmap with R1–R5 releases, milestone tracking, module associations, and status updates.",
      hierarchyType: "STORY" as const,
      status: "IN_PROGRESS" as const,
      priority: "HIGH" as const,
      dueDate: new Date("2027-02-02T00:00:00Z"),
      moduleId: moduleMap["MOD-E"].id,
      requirementId: reqMap["REQ-002"].id,
      milestoneId: milestoneRoadmapTasksId,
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
      moduleId: moduleMap["MOD-E"].id,
      requirementId: reqMap["REQ-002"].id,
      milestoneId: milestoneRoadmapTasksId,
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
      moduleId: moduleMap["MOD-B"].id,
      requirementId: reqMap["REQ-003"].id,
      milestoneId: milestoneMap["GitHub/GitLab Webhook & PR Sync"],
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
      moduleId: moduleMap["MOD-A"].id,
      milestoneId: milestoneMap["MOM Automation, Email & Teams Delivery"],
      assigneeId: pm.id,
    },
    {
      code: "TASK-009",
      title: "Evaluate pgvector Chunking Strategy for Project Knowledge",
      description: "Benchmark semantic + metadata hybrid retrieval across code, schema, and Markdown docs.",
      hierarchyType: "EPIC" as const,
      status: "BACKLOG" as const,
      priority: "MEDIUM" as const,
      moduleId: moduleMap["MOD-C"].id,
      requirementId: reqMap["REQ-004"].id,
      milestoneId: milestoneMap["Project Knowledge Base & Repo/Doc Indexing"],
      assigneeId: admin.id,
    },
    {
      code: "TASK-010",
      title: "Specify Playwright & Security Scanner Artifact Schema",
      description: "Define report format for Playwright failures, Semgrep, Trivy, Gitleaks, and OSV Scanner outputs.",
      hierarchyType: "TASK" as const,
      status: "BACKLOG" as const,
      priority: "LOW" as const,
      moduleId: moduleMap["MOD-D"].id,
      milestoneId: milestoneMap["Security Scan Aggregation (Semgrep, Trivy, Gitleaks, OSV)"],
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
      moduleId: moduleMap["MOD-E"].id,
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
      moduleId: moduleMap["MOD-C"].id,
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
      moduleId: moduleMap["MOD-B"].id,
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

  // 9a. Seed Structured Documentation linked to ENG-OPS
  const docsSeed = [
    {
      title: "Engineering Operations Platform — 5 Core Pillars & Lifecycle",
      slug: "product-vision-overview",
      category: "PRODUCT_OVERVIEW" as const,
      content: [
        "# Engineering Operations Platform — Core Vision",
        "",
        "Connects the entire software development lifecycle—from requirement planning to development, testing, release, communication, and monitoring—inside one unified workspace.",
        "",
        "## Five Core Pillars",
        "1. **Scheduling & Automated Delivery** — Recurring updates, MOM distribution, Email & Microsoft Teams channels, templates, Redis/BullMQ jobs, and future visual workflow builder.",
        "2. **Release Notes Generation & Posting** — GitHub/GitLab PR & commit monitoring with environment-specific release notes (Development, Staging, Production), AI categorization, and human approval.",
        "3. **Requirement-to-Ticket Automation** — Multi-repo (BE + FE + DB) and docs context-grounded AI breakdown, duplicate detection, inline human review, CSV export, and Azure Boards sync.",
        "4. **Testing & QA Automation** — Ticket-driven QA on `Ready for QA` across Playwright, API tests, Jest/Vitest, Appium/Maestro, k6, and security scanners (Semgrep, Trivy, Gitleaks, OSV Scanner).",
        "5. **Centralized Engineering Dashboard** — Company-wide overview, per-project workspaces, automation/QA/release dashboards, and cross-project engineering insights.",
        "",
        "## End-to-End Lifecycle",
        "Requirement Submitted -> AI Analyzes & Drafts Tickets -> Development & PR Merge -> Automated QA -> Environment Release Notes -> Scheduled Teams/Email Communication -> Centralized Dashboard.",
      ].join("\n"),
      version: 2,
      projectId: engOpsProject.id,
      moduleId: moduleMap["MOD-E"].id,
      authorId: pm.id,
    },
    {
      title: "Platform Technical Architecture & Live Deployment",
      slug: "platform-architecture-stack",
      category: "PLATFORM_ARCHITECTURE" as const,
      content: [
        "# Technical Architecture",
        "",
        "## Live Stack",
        "- **Frontend (`SD-Dashboard`):** Next.js 16 App Router, React 19, TypeScript, Tailwind CSS v4, shadcn/ui, Auth.js v5 — deployed on **Vercel** (`https://sd-dashboard-neon.vercel.app`).",
        "- **Backend (`SD-dashboard-BE`):** NestJS 12 ESM, TypeScript, Zod v4 DTO validation, Scalar API docs (`/docs`), Prisma 7 (`@prisma/adapter-pg`) — deployed on **Render** (`https://sd-dashboard-be.onrender.com`).",
        "- **Database:** Neon PostgreSQL (`sdd`).",
        "- **AI Provider:** Groq Chat Completions (`openai/gpt-oss-120b`) for multi-repo ticket generation & Azure Boards CSV export.",
        "",
        "## Planned Infrastructure",
        "- **Background Queues:** Redis + BullMQ for scheduled delivery, webhooks, and QA runners.",
        "- **Messaging:** Microsoft Graph API (Teams) + transactional Email provider.",
        "- **Storage & Observability:** AWS S3 adapter, CloudWatch, and OpenTelemetry.",
      ].join("\n"),
      version: 1,
      projectId: engOpsProject.id,
      moduleId: moduleMap["MOD-E"].id,
      authorId: admin.id,
    },
    {
      title: "Recommended Implementation Order & Release Plan (R1–R5)",
      slug: "implementation-roadmap-order",
      category: "MODULE_SPECIFICATIONS" as const,
      content: [
        "# Recommended Implementation Order",
        "",
        "1. **Dashboard Foundation (R1):** Auth, RBAC, projects, modules/roadmap graph, GitHub + Azure DevOps connections, and AI CSV generator.",
        "2. **Scheduling & Delivery (R2):** Scheduled emails, Microsoft Teams notifications, MOM distribution, and execution logs.",
        "3. **Release Management (R2):** GitHub/GitLab PR monitoring, environment-specific release notes (Dev / Staging / Prod), and human approval.",
        "4. **Requirement-to-Ticket AI (R3):** Persistent codebase indexing across BE/FE/DB, duplicate checks, and direct Azure Boards creation.",
        "5. **Testing & QA Automation (R4–R5):** Ticket-driven Playwright/API/unit/mobile/k6 execution, security scans, and QA reports.",
        "",
        "## Future Capabilities",
        "- AI PR Reviewer, AI Documentation, Deployment Monitor, Environment Manager, Incident Management, Technical Debt Tracker, AI Development Assistant, Workflow Templates.",
      ].join("\n"),
      version: 1,
      projectId: engOpsProject.id,
      moduleId: moduleMap["MOD-E"].id,
      authorId: pm.id,
    },
    {
      title: "Integrations Guide — GitHub, Azure DevOps & Groq AI",
      slug: "integrations-github-azure-ai",
      category: "INTEGRATION_DOCUMENTATION" as const,
      content: [
        "# Project-First Integrations Guide",
        "",
        "## Projects & Step-by-Step Onboarding (`/projects`)",
        "- Every GitHub repository and Azure DevOps board lives inside a Hub **Project**.",
        "- Create a project using the step-by-step wizard to connect 1+ GitHub repositories (OAuth or Org PAT), an Azure DevOps board, and Microsoft Teams / Email delivery channels.",
        "",
        "## Inside Each Project (`/projects/[id]`)",
        "- **Repositories & Actions:** Sync README/docs, PRs, branches, workflow runs, and dispatch GitHub Actions.",
        "- **Azure Board:** Sync work items, view by list or Kanban columns, and manage sprints.",
        "- **Release Notes & Channels:** Track webhook-driven release notes and linked Teams/Email channels.",
        "",
        "## AI Ticket Generator (`/ai`)",
        "- Connects one or more GitHub repositories (e.g., Backend + Frontend) + project docs + Azure Boards items.",
        "- Generates structured tickets with inline edit/review and exports an Azure Boards-ready CSV.",
      ].join("\n"),
      version: 1,
      projectId: engOpsProject.id,
      moduleId: moduleMap["MOD-C"].id,
      authorId: engineer.id,
    },
    {
      title: "Database Schema & Storage Design",
      slug: "phase-0-database-storage",
      category: "DATABASE_DESIGN" as const,
      content: [
        "# Database & Storage",
        "",
        "Uses PostgreSQL (Neon `sdd`) with Prisma ORM v7 (`@prisma/adapter-pg`).",
        "",
        "## Core Models",
        "- **Auth & Users:** `User`, `Account` (stores `github-oauth` and `github-pat` tokens server-side).",
        "- **Planning:** `PlatformModule`, `Submodule`, `Release`, `Milestone`, `Requirement`, `Task`, `Decision`, `Idea`, `WorkflowProcess`, `ActivityLog`.",
        "- **Operations:** `Project`, `RepositoryConnection`, `GitHubWorkflowRun`, `GitHubPullRequest`, `AzureDevOpsConnection`, `AzureWorkItem`, `Document`, `DocumentRevision`.",
      ].join("\n"),
      version: 2,
      projectId: engOpsProject.id,
      moduleId: moduleMap["MOD-E"].id,
      authorId: admin.id,
    },
  ];

  for (const doc of docsSeed) {
    await prisma.document.upsert({
      where: { slug: doc.slug },
      update: {
        title: doc.title,
        category: doc.category,
        content: doc.content,
        version: doc.version,
        projectId: doc.projectId,
        moduleId: doc.moduleId,
      },
      create: doc,
    });
  }

  // 9b. Seed Engineering Workflows (idempotent by title)
  const workflowsSeed = [
    {
      title: "Pull Request Review Flow",
      description: "Standard path from feature branch PR to merged code.",
      responsibleParties: "Developer, Peer Reviewer, Tech Lead",
      status: "ACTIVE" as const,
      moduleId: moduleMap["MOD-B"].id,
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
      moduleId: moduleMap["MOD-B"].id,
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
      moduleId: moduleMap["MOD-D"].id,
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
      moduleId: moduleMap["MOD-A"].id,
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
          action: "MODULE_CREATED",
          entityType: "PlatformModule",
          entityId: moduleMap["MOD-E"].id,
          entityTitle: moduleMap["MOD-E"].name,
          summary: "Initialized 6 core platform modules (MOD-A through MOD-F) and 43 submodules.",
          moduleId: moduleMap["MOD-E"].id,
          actorId: admin.id,
        },
        {
          action: "MILESTONE_COMPLETED",
          entityType: "Milestone",
          entityId: milestoneCoreWorkspaceId ?? "milestone-1",
          entityTitle: "Phase 0 Auth, RBAC & Persistent Shell",
          summary: "Completed R1 milestone: Auth.js authentication, RBAC roles, and PostgreSQL schema.",
          moduleId: moduleMap["MOD-E"].id,
          actorId: admin.id,
        },
        {
          action: "DECISION_RECORDED",
          entityType: "Decision",
          entityId: "DEC-001",
          entityTitle: "DEC-001: Next.js Server-Side Architecture for Phase 0",
          summary: "Approved modular monolith architecture in Next.js App Router for Phase 0.",
          moduleId: moduleMap["MOD-E"].id,
          actorId: admin.id,
        },
        {
          action: "REQUIREMENT_CREATED",
          entityType: "Requirement",
          entityId: reqMap["REQ-003"].id,
          entityTitle: "REQ-003: Human Approval Gate for Release Note Publishing",
          summary: "Proposed release governance requirement for Module B.",
          moduleId: moduleMap["MOD-B"].id,
          actorId: pm.id,
        },
        {
          action: "TASK_CREATED",
          entityType: "Task",
          entityId: "TASK-004",
          entityTitle: "TASK-004: Build Platform Modules Catalogue & Detail Workspace",
          summary: "Started implementation of /modules and /modules/[id] pages.",
          moduleId: moduleMap["MOD-E"].id,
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
