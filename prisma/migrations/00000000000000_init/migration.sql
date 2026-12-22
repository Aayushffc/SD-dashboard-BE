-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('ADMIN', 'PROJECT_MANAGER', 'TEAM_MEMBER', 'VIEWER');

-- CreateEnum
CREATE TYPE "ModuleStatus" AS ENUM ('PROPOSED', 'PLANNED', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED', 'ON_HOLD');

-- CreateEnum
CREATE TYPE "Priority" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "ReleaseStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD');

-- CreateEnum
CREATE TYPE "MilestoneStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'DELAYED');

-- CreateEnum
CREATE TYPE "RequirementType" AS ENUM ('FUNCTIONAL', 'NON_FUNCTIONAL', 'TECHNICAL', 'SECURITY', 'INFRASTRUCTURE', 'INTEGRATION', 'UX_UI');

-- CreateEnum
CREATE TYPE "RequirementStatus" AS ENUM ('DRAFT', 'PROPOSED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED');

-- CreateEnum
CREATE TYPE "TaskHierarchyType" AS ENUM ('EPIC', 'FEATURE', 'STORY', 'TASK', 'SUBTASK');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('BACKLOG', 'PLANNED', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED');

-- CreateEnum
CREATE TYPE "DocumentCategory" AS ENUM ('PRODUCT_OVERVIEW', 'PLATFORM_ARCHITECTURE', 'TECHNOLOGY_STACK', 'DATABASE_DESIGN', 'API_DOCUMENTATION', 'MODULE_SPECIFICATIONS', 'INTEGRATION_DOCUMENTATION', 'SECURITY_ARCHITECTURE', 'DEVELOPMENT_GUIDELINES', 'DEPLOYMENT_DOCUMENTATION');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('DATABASE', 'S3');

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('ACTIVE', 'PLANNING', 'MAINTENANCE', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "WorkflowStatus" AS ENUM ('DRAFT', 'ACTIVE', 'UNDER_REVIEW', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "IdeaStatus" AS ENUM ('SUBMITTED', 'UNDER_DISCUSSION', 'APPROVED', 'REJECTED', 'PLANNED', 'IMPLEMENTED');

-- CreateEnum
CREATE TYPE "DecisionStatus" AS ENUM ('PROPOSED', 'UNDER_DISCUSSION', 'APPROVED', 'REJECTED', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ActivityAction" AS ENUM ('MODULE_CREATED', 'MODULE_UPDATED', 'SUBMODULE_CREATED', 'SUBMODULE_UPDATED', 'SUBMODULE_DELETED', 'REQUIREMENT_CREATED', 'REQUIREMENT_UPDATED', 'TASK_CREATED', 'TASK_UPDATED', 'TASK_COMPLETED', 'TASK_DELETED', 'ROADMAP_UPDATED', 'MILESTONE_COMPLETED', 'DOCUMENTATION_CREATED', 'DOCUMENTATION_UPDATED', 'DECISION_RECORDED', 'TEAM_MEMBER_UPDATED', 'IDEA_CREATED', 'WORKFLOW_CREATED', 'DELIVERY_SCHEDULED', 'DELIVERY_SENT', 'DELIVERY_FAILED', 'RELEASE_CREATED', 'RELEASE_PUBLISHED');

-- CreateEnum
CREATE TYPE "DeliveryContentType" AS ENUM ('MOM', 'DAILY_UPDATE', 'WEEKLY_REPORT', 'RELEASE_NOTES', 'QA_REPORT', 'SECURITY_REPORT', 'ANNOUNCEMENT', 'REMINDER', 'DEPLOYMENT_NOTIFICATION', 'INCIDENT_NOTIFICATION', 'CUSTOM');

-- CreateEnum
CREATE TYPE "DeliveryChannelType" AS ENUM ('EMAIL', 'MICROSOFT_TEAMS', 'DASHBOARD');

-- CreateEnum
CREATE TYPE "ScheduleFrequency" AS ENUM ('ONCE', 'DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'CUSTOM');

-- CreateEnum
CREATE TYPE "ScheduleStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'PROCESSING', 'SENT', 'FAILED', 'PARTIALLY_FAILED', 'RETRY_SCHEDULED', 'CANCELLED', 'AWAITING_APPROVAL');

-- CreateEnum
CREATE TYPE "AutomationEventType" AS ENUM ('PR_MERGED', 'RELEASE_CREATED', 'DEPLOYMENT_SUCCEEDED', 'DEPLOYMENT_FAILED', 'TICKET_READY_FOR_QA', 'QA_COMPLETED', 'SECURITY_SCAN_COMPLETED', 'REQUIREMENT_APPROVED', 'TASK_OVERDUE', 'INCIDENT_CREATED');

-- CreateEnum
CREATE TYPE "ProjectReleaseType" AS ENUM ('MAJOR', 'MINOR', 'PATCH', 'HOTFIX', 'BETA', 'INTERNAL');

-- CreateEnum
CREATE TYPE "ProjectReleaseEnvironment" AS ENUM ('DEVELOPMENT', 'STAGING', 'PRODUCTION', 'INTERNAL');

-- CreateEnum
CREATE TYPE "ProjectReleaseStatus" AS ENUM ('DRAFT', 'COLLECTING_CHANGES', 'NOTES_GENERATED', 'UNDER_REVIEW', 'APPROVED', 'READY_TO_PUBLISH', 'PUBLISHED', 'PARTIALLY_PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "DeploymentState" AS ENUM ('NOT_DEPLOYED', 'DEPLOYING', 'DEPLOYED', 'FAILED');

-- CreateEnum
CREATE TYPE "QaSignOffStatus" AS ENUM ('NOT_REQUESTED', 'PENDING', 'PASSED', 'FAILED');

-- CreateEnum
CREATE TYPE "ReleaseChangeCategory" AS ENUM ('NEW_FEATURES', 'IMPROVEMENTS', 'BUG_FIXES', 'PERFORMANCE', 'SECURITY', 'INFRASTRUCTURE', 'BREAKING_CHANGES', 'DEPRECATED', 'KNOWN_ISSUES', 'INTERNAL_CHANGES');

-- CreateEnum
CREATE TYPE "ReleaseChangeSourceType" AS ENUM ('GITHUB_PR', 'GITHUB_COMMIT', 'AZURE_WORK_ITEM', 'MANUAL', 'CICD');

-- CreateEnum
CREATE TYPE "ReleaseNoteAudience" AS ENUM ('TECHNICAL', 'BUSINESS', 'USER_FACING', 'INTERNAL', 'EXECUTIVE');

-- CreateEnum
CREATE TYPE "ReleaseNoteVisibility" AS ENUM ('INTERNAL_ONLY', 'PUBLIC');

-- CreateEnum
CREATE TYPE "ReleasePublicationStatus" AS ENUM ('QUEUED', 'PUBLISHING', 'PUBLISHED', 'FAILED', 'PARTIALLY_PUBLISHED', 'AWAITING_APPROVAL', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ReleasePublishTarget" AS ENUM ('INTERNAL_CHANGELOG', 'GITHUB_RELEASE', 'EMAIL', 'MICROSOFT_TEAMS', 'DASHBOARD');

-- CreateEnum
CREATE TYPE "ReleaseApprovalDecision" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "emailVerified" TIMESTAMP(3),
    "image" TEXT,
    "passwordHash" TEXT,
    "role" "UserRole" NOT NULL DEFAULT 'TEAM_MEMBER',
    "designation" TEXT,
    "responsibilities" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerAccountId" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("provider","providerAccountId")
);

-- CreateTable
CREATE TABLE "Session" (
    "sessionToken" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL
);

-- CreateTable
CREATE TABLE "VerificationToken" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VerificationToken_pkey" PRIMARY KEY ("identifier","token")
);

-- CreateTable
CREATE TABLE "PlatformModule" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortDescription" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "objectives" TEXT,
    "functionalities" JSONB NOT NULL DEFAULT '[]',
    "architectureNotes" TEXT,
    "technicalConsiderations" TEXT,
    "dependenciesNote" TEXT,
    "integrationRequirements" TEXT,
    "implementationNotes" TEXT,
    "status" "ModuleStatus" NOT NULL DEFAULT 'PLANNED',
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ownerId" TEXT,
    "releaseId" TEXT,

    CONSTRAINT "PlatformModule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Submodule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "ModuleStatus" NOT NULL DEFAULT 'PLANNED',
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleId" TEXT NOT NULL,

    CONSTRAINT "Submodule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Release" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "status" "ReleaseStatus" NOT NULL DEFAULT 'PLANNED',
    "targetDate" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Release_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Milestone" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "status" "MilestoneStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "targetDate" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "releaseId" TEXT NOT NULL,

    CONSTRAINT "Milestone_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Requirement" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "type" "RequirementType" NOT NULL DEFAULT 'FUNCTIONAL',
    "status" "RequirementStatus" NOT NULL DEFAULT 'PROPOSED',
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "acceptanceCriteria" TEXT,
    "dependenciesNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleId" TEXT,
    "submoduleId" TEXT,
    "ownerId" TEXT,

    CONSTRAINT "Requirement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "implementationNotes" TEXT,
    "hierarchyType" "TaskHierarchyType" NOT NULL DEFAULT 'TASK',
    "status" "TaskStatus" NOT NULL DEFAULT 'BACKLOG',
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "dueDate" TIMESTAMP(3),
    "dependenciesNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleId" TEXT,
    "submoduleId" TEXT,
    "requirementId" TEXT,
    "milestoneId" TEXT,
    "assigneeId" TEXT,
    "parentTaskId" TEXT,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Document" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "category" "DocumentCategory" NOT NULL DEFAULT 'PRODUCT_OVERVIEW',
    "content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleId" TEXT,
    "projectId" TEXT,
    "requirementId" TEXT,
    "authorId" TEXT,

    CONSTRAINT "Document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DocumentRevision" (
    "id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "summary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "documentId" TEXT NOT NULL,
    "editedById" TEXT,

    CONSTRAINT "DocumentRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Attachment" (
    "id" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageProvider" "StorageProvider" NOT NULL DEFAULT 'DATABASE',
    "storageKey" TEXT NOT NULL,
    "contentBytes" BYTEA,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "documentId" TEXT,
    "uploadedById" TEXT,

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkflowProcess" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "steps" JSONB NOT NULL DEFAULT '[]',
    "responsibleParties" TEXT,
    "status" "WorkflowStatus" NOT NULL DEFAULT 'DRAFT',
    "documentation" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleId" TEXT,
    "ownerId" TEXT,

    CONSTRAINT "WorkflowProcess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Idea" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "benefits" TEXT,
    "reasoning" TEXT,
    "status" "IdeaStatus" NOT NULL DEFAULT 'SUBMITTED',
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleId" TEXT,
    "authorId" TEXT,
    "convertedRequirementId" TEXT,

    CONSTRAINT "Idea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Decision" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "proposedSolution" TEXT,
    "alternativesConsidered" TEXT,
    "reasoning" TEXT,
    "finalDecision" TEXT,
    "status" "DecisionStatus" NOT NULL DEFAULT 'PROPOSED',
    "decisionDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "moduleId" TEXT,
    "requirementId" TEXT,
    "ownerId" TEXT,

    CONSTRAINT "Decision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ActivityLog" (
    "id" TEXT NOT NULL,
    "action" "ActivityAction" NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "entityTitle" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "moduleId" TEXT,
    "actorId" TEXT,

    CONSTRAINT "ActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceSetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "workspaceName" TEXT NOT NULL DEFAULT 'Engineering Operations Hub',
    "currentPhase" TEXT NOT NULL DEFAULT 'Phase 0 — Foundation Workspace',
    "description" TEXT,
    "defaultTimezone" TEXT NOT NULL DEFAULT 'UTC',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorkspaceSetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "status" "ProjectStatus" NOT NULL DEFAULT 'ACTIVE',
    "techStack" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "ownerId" TEXT,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepositoryConnection" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'GITHUB',
    "owner" TEXT NOT NULL,
    "repo" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "defaultBranch" TEXT NOT NULL DEFAULT 'main',
    "url" TEXT NOT NULL,
    "description" TEXT,
    "isPrivate" BOOLEAN NOT NULL DEFAULT false,
    "starsCount" INTEGER NOT NULL DEFAULT 0,
    "openPrCount" INTEGER NOT NULL DEFAULT 0,
    "readmeContent" TEXT,
    "readmeSyncedAt" TIMESTAMP(3),
    "lastSyncedAt" TIMESTAMP(3),
    "autoReleaseOnPush" BOOLEAN NOT NULL DEFAULT false,
    "autoReleaseBranches" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "autoPublishToGitHub" BOOLEAN NOT NULL DEFAULT true,
    "autoReleaseNotify" BOOLEAN NOT NULL DEFAULT true,
    "githubWebhookId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepositoryConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GitHubWorkflowRun" (
    "id" TEXT NOT NULL,
    "githubRunId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "branch" TEXT,
    "commitSha" TEXT,
    "event" TEXT,
    "status" TEXT NOT NULL,
    "conclusion" TEXT,
    "htmlUrl" TEXT NOT NULL,
    "runNumber" INTEGER,
    "startedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "repositoryId" TEXT NOT NULL,

    CONSTRAINT "GitHubWorkflowRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GitHubPullRequest" (
    "id" TEXT NOT NULL,
    "prNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "author" TEXT,
    "state" TEXT NOT NULL,
    "sourceBranch" TEXT,
    "targetBranch" TEXT,
    "htmlUrl" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "repositoryId" TEXT NOT NULL,

    CONSTRAINT "GitHubPullRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AzureDevOpsConnection" (
    "id" TEXT NOT NULL,
    "organization" TEXT NOT NULL,
    "azureProject" TEXT NOT NULL,
    "lastSyncedAt" TIMESTAMP(3),
    "workItemCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "AzureDevOpsConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AzureWorkItem" (
    "id" TEXT NOT NULL,
    "externalId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "workItemType" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "assignedTo" TEXT,
    "priority" INTEGER,
    "url" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "AzureWorkItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "contentType" "DeliveryContentType" NOT NULL DEFAULT 'CUSTOM',
    "subjectTemplate" TEXT NOT NULL,
    "bodyTemplate" TEXT NOT NULL,
    "variables" TEXT[],
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "ContentTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryDestination" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "channelType" "DeliveryChannelType" NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "emailRecipients" TEXT[],
    "ccRecipients" TEXT[],
    "bccRecipients" TEXT[],
    "teamsWebhookUrl" TEXT,
    "teamsTeamId" TEXT,
    "teamsTeamName" TEXT,
    "teamsChannelId" TEXT,
    "teamsChannelName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "DeliveryDestination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliverySchedule" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "contentType" "DeliveryContentType" NOT NULL DEFAULT 'CUSTOM',
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "templateVariables" JSONB,
    "frequency" "ScheduleFrequency" NOT NULL DEFAULT 'ONCE',
    "status" "ScheduleStatus" NOT NULL DEFAULT 'ACTIVE',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "runAt" TIMESTAMP(3) NOT NULL,
    "nextRunAt" TIMESTAMP(3),
    "lastRunAt" TIMESTAMP(3),
    "timeOfDay" TEXT,
    "weekdays" INTEGER[],
    "dayOfMonth" INTEGER,
    "intervalDays" INTEGER,
    "rrule" TEXT,
    "endDate" TIMESTAMP(3),
    "maxOccurrences" INTEGER,
    "occurrenceCount" INTEGER NOT NULL DEFAULT 0,
    "skipNextRun" BOOLEAN NOT NULL DEFAULT false,
    "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "templateId" TEXT,
    "projectId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "DeliverySchedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryScheduleDestination" (
    "id" TEXT NOT NULL,
    "scheduleId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DeliveryScheduleDestination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryExecution" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "contentType" "DeliveryContentType" NOT NULL,
    "subject" TEXT NOT NULL,
    "renderedBody" TEXT NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "triggerMode" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "scheduledFor" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "totalDestinations" INTEGER NOT NULL DEFAULT 0,
    "sentCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "errorSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "scheduleId" TEXT,
    "automationRuleId" TEXT,
    "projectId" TEXT,
    "triggeredById" TEXT,
    "approvedById" TEXT,

    CONSTRAINT "DeliveryExecution_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DeliveryAttempt" (
    "id" TEXT NOT NULL,
    "destinationName" TEXT NOT NULL,
    "channelType" "DeliveryChannelType" NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "attemptNumber" INTEGER NOT NULL DEFAULT 1,
    "providerResponse" TEXT,
    "errorMessage" TEXT,
    "nextRetryAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "executionId" TEXT NOT NULL,
    "destinationId" TEXT,

    CONSTRAINT "DeliveryAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "eventType" "AutomationEventType" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "conditions" JSONB,
    "contentType" "DeliveryContentType" NOT NULL DEFAULT 'CUSTOM',
    "subjectTemplate" TEXT NOT NULL,
    "bodyTemplate" TEXT NOT NULL,
    "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    "lastTriggeredAt" TIMESTAMP(3),
    "triggerCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "templateId" TEXT,
    "projectId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "AutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRuleDestination" (
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "destinationId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRuleDestination_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseTemplate" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "releaseType" "ProjectReleaseType",
    "defaultAudience" "ReleaseNoteAudience" NOT NULL DEFAULT 'INTERNAL',
    "categories" "ReleaseChangeCategory"[],
    "templateBody" TEXT NOT NULL,
    "requireApproval" BOOLEAN NOT NULL DEFAULT true,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "ReleaseTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectRelease" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "releaseType" "ProjectReleaseType" NOT NULL DEFAULT 'MINOR',
    "environment" "ProjectReleaseEnvironment" NOT NULL DEFAULT 'PRODUCTION',
    "status" "ProjectReleaseStatus" NOT NULL DEFAULT 'DRAFT',
    "deploymentStatus" "DeploymentState" NOT NULL DEFAULT 'NOT_DEPLOYED',
    "qaSignOffStatus" "QaSignOffStatus" NOT NULL DEFAULT 'NOT_REQUESTED',
    "qaSummary" TEXT,
    "linkedRequirements" TEXT[],
    "sourceBranch" TEXT,
    "previousVersion" TEXT,
    "targetTag" TEXT,
    "commitRange" TEXT,
    "buildNumber" TEXT,
    "deploymentUrl" TEXT,
    "plannedDate" TIMESTAMP(3),
    "deployedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "changesSnapshotAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "repositoryId" TEXT,
    "previousReleaseId" TEXT,
    "ownerId" TEXT,

    CONSTRAINT "ProjectRelease_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectReleaseChange" (
    "id" TEXT NOT NULL,
    "sourceType" "ReleaseChangeSourceType" NOT NULL,
    "category" "ReleaseChangeCategory" NOT NULL DEFAULT 'IMPROVEMENTS',
    "aiSuggestedCategory" "ReleaseChangeCategory",
    "visibility" "ReleaseNoteVisibility" NOT NULL DEFAULT 'INTERNAL_ONLY',
    "title" TEXT NOT NULL,
    "description" TEXT,
    "aiSummary" TEXT,
    "author" TEXT,
    "externalRef" TEXT,
    "externalUrl" TEXT,
    "commitSha" TEXT,
    "prNumber" INTEGER,
    "workItemId" INTEGER,
    "isManual" BOOLEAN NOT NULL DEFAULT false,
    "isExcluded" BOOLEAN NOT NULL DEFAULT false,
    "rawMetadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "releaseId" TEXT NOT NULL,

    CONSTRAINT "ProjectReleaseChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectReleaseNote" (
    "id" TEXT NOT NULL,
    "audience" "ReleaseNoteAudience" NOT NULL DEFAULT 'INTERNAL',
    "visibility" "ReleaseNoteVisibility" NOT NULL DEFAULT 'INTERNAL_ONLY',
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "markdownContent" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL DEFAULT 1,
    "isApproved" BOOLEAN NOT NULL DEFAULT false,
    "approvedVersion" INTEGER,
    "lastGeneratedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "releaseId" TEXT NOT NULL,
    "templateId" TEXT,
    "editedById" TEXT,

    CONSTRAINT "ProjectReleaseNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectReleaseNoteVersion" (
    "id" TEXT NOT NULL,
    "versionNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "markdownContent" TEXT NOT NULL,
    "changeSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "noteId" TEXT NOT NULL,
    "createdById" TEXT,

    CONSTRAINT "ProjectReleaseNoteVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectReleaseApproval" (
    "id" TEXT NOT NULL,
    "noteVersion" INTEGER NOT NULL,
    "decision" "ReleaseApprovalDecision" NOT NULL DEFAULT 'PENDING',
    "comment" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releaseId" TEXT NOT NULL,
    "noteId" TEXT,
    "reviewerId" TEXT,

    CONSTRAINT "ProjectReleaseApproval_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectReleasePublication" (
    "id" TEXT NOT NULL,
    "noteVersion" INTEGER NOT NULL,
    "targetType" "ReleasePublishTarget" NOT NULL,
    "targetName" TEXT NOT NULL,
    "schedulerExecutionId" TEXT,
    "status" "ReleasePublicationStatus" NOT NULL DEFAULT 'QUEUED',
    "idempotencyKey" TEXT NOT NULL,
    "externalUrl" TEXT,
    "externalReleaseId" TEXT,
    "providerResponse" TEXT,
    "errorMessage" TEXT,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "releaseId" TEXT NOT NULL,
    "noteId" TEXT,
    "destinationId" TEXT,
    "publishedById" TEXT,

    CONSTRAINT "ProjectReleasePublication_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReleaseActivityLog" (
    "id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releaseId" TEXT NOT NULL,
    "actorId" TEXT,

    CONSTRAINT "ReleaseActivityLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Session_sessionToken_key" ON "Session"("sessionToken");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformModule_code_key" ON "PlatformModule"("code");

-- CreateIndex
CREATE UNIQUE INDEX "PlatformModule_slug_key" ON "PlatformModule"("slug");

-- CreateIndex
CREATE INDEX "PlatformModule_status_priority_idx" ON "PlatformModule"("status", "priority");

-- CreateIndex
CREATE INDEX "Submodule_moduleId_idx" ON "Submodule"("moduleId");

-- CreateIndex
CREATE UNIQUE INDEX "Release_code_key" ON "Release"("code");

-- CreateIndex
CREATE INDEX "Milestone_releaseId_status_idx" ON "Milestone"("releaseId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Requirement_code_key" ON "Requirement"("code");

-- CreateIndex
CREATE INDEX "Requirement_moduleId_status_idx" ON "Requirement"("moduleId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Task_code_key" ON "Task"("code");

-- CreateIndex
CREATE INDEX "Task_status_priority_idx" ON "Task"("status", "priority");

-- CreateIndex
CREATE INDEX "Task_moduleId_idx" ON "Task"("moduleId");

-- CreateIndex
CREATE UNIQUE INDEX "Document_slug_key" ON "Document"("slug");

-- CreateIndex
CREATE INDEX "Document_category_idx" ON "Document"("category");

-- CreateIndex
CREATE UNIQUE INDEX "Idea_convertedRequirementId_key" ON "Idea"("convertedRequirementId");

-- CreateIndex
CREATE UNIQUE INDEX "Decision_code_key" ON "Decision"("code");

-- CreateIndex
CREATE INDEX "Decision_status_moduleId_idx" ON "Decision"("status", "moduleId");

-- CreateIndex
CREATE INDEX "ActivityLog_createdAt_idx" ON "ActivityLog"("createdAt" DESC);

-- CreateIndex
CREATE INDEX "ActivityLog_moduleId_idx" ON "ActivityLog"("moduleId");

-- CreateIndex
CREATE UNIQUE INDEX "Project_code_key" ON "Project"("code");

-- CreateIndex
CREATE UNIQUE INDEX "RepositoryConnection_fullName_key" ON "RepositoryConnection"("fullName");

-- CreateIndex
CREATE INDEX "RepositoryConnection_projectId_idx" ON "RepositoryConnection"("projectId");

-- CreateIndex
CREATE INDEX "GitHubWorkflowRun_repositoryId_startedAt_idx" ON "GitHubWorkflowRun"("repositoryId", "startedAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "GitHubWorkflowRun_repositoryId_githubRunId_key" ON "GitHubWorkflowRun"("repositoryId", "githubRunId");

-- CreateIndex
CREATE INDEX "GitHubPullRequest_repositoryId_state_idx" ON "GitHubPullRequest"("repositoryId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "GitHubPullRequest_repositoryId_prNumber_key" ON "GitHubPullRequest"("repositoryId", "prNumber");

-- CreateIndex
CREATE UNIQUE INDEX "AzureDevOpsConnection_projectId_key" ON "AzureDevOpsConnection"("projectId");

-- CreateIndex
CREATE INDEX "AzureWorkItem_projectId_state_idx" ON "AzureWorkItem"("projectId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "AzureWorkItem_projectId_externalId_key" ON "AzureWorkItem"("projectId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "ContentTemplate_slug_key" ON "ContentTemplate"("slug");

-- CreateIndex
CREATE INDEX "ContentTemplate_contentType_idx" ON "ContentTemplate"("contentType");

-- CreateIndex
CREATE INDEX "ContentTemplate_projectId_idx" ON "ContentTemplate"("projectId");

-- CreateIndex
CREATE INDEX "DeliveryDestination_channelType_isActive_idx" ON "DeliveryDestination"("channelType", "isActive");

-- CreateIndex
CREATE INDEX "DeliveryDestination_projectId_idx" ON "DeliveryDestination"("projectId");

-- CreateIndex
CREATE INDEX "DeliverySchedule_status_nextRunAt_idx" ON "DeliverySchedule"("status", "nextRunAt");

-- CreateIndex
CREATE INDEX "DeliverySchedule_projectId_idx" ON "DeliverySchedule"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "DeliveryScheduleDestination_scheduleId_destinationId_key" ON "DeliveryScheduleDestination"("scheduleId", "destinationId");

-- CreateIndex
CREATE INDEX "DeliveryExecution_status_createdAt_idx" ON "DeliveryExecution"("status", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "DeliveryExecution_scheduleId_idx" ON "DeliveryExecution"("scheduleId");

-- CreateIndex
CREATE INDEX "DeliveryExecution_projectId_idx" ON "DeliveryExecution"("projectId");

-- CreateIndex
CREATE INDEX "DeliveryAttempt_executionId_idx" ON "DeliveryAttempt"("executionId");

-- CreateIndex
CREATE INDEX "DeliveryAttempt_status_nextRetryAt_idx" ON "DeliveryAttempt"("status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "AutomationRule_eventType_isActive_idx" ON "AutomationRule"("eventType", "isActive");

-- CreateIndex
CREATE INDEX "AutomationRule_projectId_idx" ON "AutomationRule"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRuleDestination_ruleId_destinationId_key" ON "AutomationRuleDestination"("ruleId", "destinationId");

-- CreateIndex
CREATE UNIQUE INDEX "ReleaseTemplate_slug_key" ON "ReleaseTemplate"("slug");

-- CreateIndex
CREATE INDEX "ReleaseTemplate_projectId_idx" ON "ReleaseTemplate"("projectId");

-- CreateIndex
CREATE INDEX "ProjectRelease_projectId_status_idx" ON "ProjectRelease"("projectId", "status");

-- CreateIndex
CREATE INDEX "ProjectRelease_createdAt_idx" ON "ProjectRelease"("createdAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "ProjectRelease_projectId_version_environment_key" ON "ProjectRelease"("projectId", "version", "environment");

-- CreateIndex
CREATE INDEX "ProjectReleaseChange_releaseId_category_idx" ON "ProjectReleaseChange"("releaseId", "category");

-- CreateIndex
CREATE INDEX "ProjectReleaseChange_releaseId_isExcluded_idx" ON "ProjectReleaseChange"("releaseId", "isExcluded");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectReleaseNote_releaseId_audience_key" ON "ProjectReleaseNote"("releaseId", "audience");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectReleaseNoteVersion_noteId_versionNumber_key" ON "ProjectReleaseNoteVersion"("noteId", "versionNumber");

-- CreateIndex
CREATE INDEX "ProjectReleaseApproval_releaseId_decision_idx" ON "ProjectReleaseApproval"("releaseId", "decision");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectReleasePublication_idempotencyKey_key" ON "ProjectReleasePublication"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ProjectReleasePublication_releaseId_status_idx" ON "ProjectReleasePublication"("releaseId", "status");

-- CreateIndex
CREATE INDEX "ReleaseActivityLog_releaseId_createdAt_idx" ON "ReleaseActivityLog"("releaseId", "createdAt" DESC);

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformModule" ADD CONSTRAINT "PlatformModule_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlatformModule" ADD CONSTRAINT "PlatformModule_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submodule" ADD CONSTRAINT "Submodule_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "Release"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_submoduleId_fkey" FOREIGN KEY ("submoduleId") REFERENCES "Submodule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Requirement" ADD CONSTRAINT "Requirement_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_submoduleId_fkey" FOREIGN KEY ("submoduleId") REFERENCES "Submodule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "Requirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_milestoneId_fkey" FOREIGN KEY ("milestoneId") REFERENCES "Milestone"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_parentTaskId_fkey" FOREIGN KEY ("parentTaskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "Requirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentRevision" ADD CONSTRAINT "DocumentRevision_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DocumentRevision" ADD CONSTRAINT "DocumentRevision_editedById_fkey" FOREIGN KEY ("editedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "Document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowProcess" ADD CONSTRAINT "WorkflowProcess_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkflowProcess" ADD CONSTRAINT "WorkflowProcess_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Idea" ADD CONSTRAINT "Idea_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Idea" ADD CONSTRAINT "Idea_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Idea" ADD CONSTRAINT "Idea_convertedRequirementId_fkey" FOREIGN KEY ("convertedRequirementId") REFERENCES "Requirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_requirementId_fkey" FOREIGN KEY ("requirementId") REFERENCES "Requirement"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ActivityLog" ADD CONSTRAINT "ActivityLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepositoryConnection" ADD CONSTRAINT "RepositoryConnection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GitHubWorkflowRun" ADD CONSTRAINT "GitHubWorkflowRun_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GitHubPullRequest" ADD CONSTRAINT "GitHubPullRequest_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AzureDevOpsConnection" ADD CONSTRAINT "AzureDevOpsConnection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AzureWorkItem" ADD CONSTRAINT "AzureWorkItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentTemplate" ADD CONSTRAINT "ContentTemplate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentTemplate" ADD CONSTRAINT "ContentTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryDestination" ADD CONSTRAINT "DeliveryDestination_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryDestination" ADD CONSTRAINT "DeliveryDestination_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverySchedule" ADD CONSTRAINT "DeliverySchedule_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ContentTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverySchedule" ADD CONSTRAINT "DeliverySchedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverySchedule" ADD CONSTRAINT "DeliverySchedule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryScheduleDestination" ADD CONSTRAINT "DeliveryScheduleDestination_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "DeliverySchedule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryScheduleDestination" ADD CONSTRAINT "DeliveryScheduleDestination_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "DeliveryDestination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryExecution" ADD CONSTRAINT "DeliveryExecution_scheduleId_fkey" FOREIGN KEY ("scheduleId") REFERENCES "DeliverySchedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryExecution" ADD CONSTRAINT "DeliveryExecution_automationRuleId_fkey" FOREIGN KEY ("automationRuleId") REFERENCES "AutomationRule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryExecution" ADD CONSTRAINT "DeliveryExecution_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryExecution" ADD CONSTRAINT "DeliveryExecution_triggeredById_fkey" FOREIGN KEY ("triggeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryExecution" ADD CONSTRAINT "DeliveryExecution_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAttempt" ADD CONSTRAINT "DeliveryAttempt_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "DeliveryExecution"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryAttempt" ADD CONSTRAINT "DeliveryAttempt_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "DeliveryDestination"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ContentTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRuleDestination" ADD CONSTRAINT "AutomationRuleDestination_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "AutomationRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRuleDestination" ADD CONSTRAINT "AutomationRuleDestination_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "DeliveryDestination"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseTemplate" ADD CONSTRAINT "ReleaseTemplate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseTemplate" ADD CONSTRAINT "ReleaseTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRelease" ADD CONSTRAINT "ProjectRelease_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRelease" ADD CONSTRAINT "ProjectRelease_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRelease" ADD CONSTRAINT "ProjectRelease_previousReleaseId_fkey" FOREIGN KEY ("previousReleaseId") REFERENCES "ProjectRelease"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectRelease" ADD CONSTRAINT "ProjectRelease_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseChange" ADD CONSTRAINT "ProjectReleaseChange_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProjectRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseNote" ADD CONSTRAINT "ProjectReleaseNote_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProjectRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseNote" ADD CONSTRAINT "ProjectReleaseNote_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "ReleaseTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseNote" ADD CONSTRAINT "ProjectReleaseNote_editedById_fkey" FOREIGN KEY ("editedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseNoteVersion" ADD CONSTRAINT "ProjectReleaseNoteVersion_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "ProjectReleaseNote"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseNoteVersion" ADD CONSTRAINT "ProjectReleaseNoteVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseApproval" ADD CONSTRAINT "ProjectReleaseApproval_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProjectRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseApproval" ADD CONSTRAINT "ProjectReleaseApproval_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "ProjectReleaseNote"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleaseApproval" ADD CONSTRAINT "ProjectReleaseApproval_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleasePublication" ADD CONSTRAINT "ProjectReleasePublication_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProjectRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleasePublication" ADD CONSTRAINT "ProjectReleasePublication_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "ProjectReleaseNote"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleasePublication" ADD CONSTRAINT "ProjectReleasePublication_destinationId_fkey" FOREIGN KEY ("destinationId") REFERENCES "DeliveryDestination"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectReleasePublication" ADD CONSTRAINT "ProjectReleasePublication_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseActivityLog" ADD CONSTRAINT "ReleaseActivityLog_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProjectRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseActivityLog" ADD CONSTRAINT "ReleaseActivityLog_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
