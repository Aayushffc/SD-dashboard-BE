-- CreateEnum
CREATE TYPE "QaTestType" AS ENUM ('UNIT', 'INTEGRATION', 'API', 'E2E', 'UI', 'MOBILE', 'PERFORMANCE', 'SECURITY', 'MANUAL', 'CODE_QUALITY');

-- CreateEnum
CREATE TYPE "QaAutomationStatus" AS ENUM ('MANUAL', 'AUTOMATED', 'PLANNED');

-- CreateEnum
CREATE TYPE "QaExecutionStatus" AS ENUM ('PENDING', 'RUNNING', 'PASSED', 'FAILED', 'BLOCKED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "QaExecutionMode" AS ENUM ('MANUAL', 'AUTOMATED_CI');

-- CreateEnum
CREATE TYPE "QaDefectSeverity" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "QaDefectStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'VERIFIED', 'WONT_FIX');

-- AlterTable
ALTER TABLE "RepoTestProfile" ADD COLUMN     "cleanupInstructions" TEXT,
ADD COLUMN     "envExampleVars" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "isVerified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "knownLimitations" TEXT,
ADD COLUMN     "languages" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "reportFormats" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "runtimeVersions" TEXT,
ADD COLUMN     "setupInstructions" TEXT,
ADD COLUMN     "testCommands" JSONB,
ADD COLUMN     "testEnvironments" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- CreateTable
CREATE TABLE "QaTestSuite" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "suiteType" "QaTestType" NOT NULL DEFAULT 'INTEGRATION',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "moduleId" TEXT,
    "repositoryId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "QaTestSuite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaTestCase" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "preconditions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "steps" JSONB NOT NULL DEFAULT '[]',
    "expectedResult" TEXT NOT NULL,
    "testData" TEXT,
    "priority" "Priority" NOT NULL DEFAULT 'MEDIUM',
    "severity" "QaDefectSeverity" NOT NULL DEFAULT 'MEDIUM',
    "testType" "QaTestType" NOT NULL DEFAULT 'MANUAL',
    "automationStatus" "QaAutomationStatus" NOT NULL DEFAULT 'MANUAL',
    "framework" TEXT,
    "automatedFilePath" TEXT,
    "versionTag" TEXT,
    "branchName" TEXT,
    "pullRequestNumber" INTEGER,
    "lastStatus" "QaExecutionStatus" NOT NULL DEFAULT 'PENDING',
    "lastRunAt" TIMESTAMP(3),
    "isAiGenerated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "moduleId" TEXT,
    "repositoryId" TEXT,
    "azureWorkItemId" TEXT,
    "createdById" TEXT,

    CONSTRAINT "QaTestCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaSuiteCase" (
    "id" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "suiteId" TEXT NOT NULL,
    "testCaseId" TEXT NOT NULL,

    CONSTRAINT "QaSuiteCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaTestRun" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "executionMode" "QaExecutionMode" NOT NULL DEFAULT 'MANUAL',
    "scopeType" TEXT NOT NULL DEFAULT 'SUITE',
    "scopeRef" TEXT,
    "status" "QaExecutionStatus" NOT NULL DEFAULT 'RUNNING',
    "branch" TEXT,
    "commitSha" TEXT,
    "environment" TEXT,
    "workflowId" TEXT,
    "githubRunId" TEXT,
    "githubRunUrl" TEXT,
    "totalCount" INTEGER NOT NULL DEFAULT 0,
    "passedCount" INTEGER NOT NULL DEFAULT 0,
    "failedCount" INTEGER NOT NULL DEFAULT 0,
    "blockedCount" INTEGER NOT NULL DEFAULT 0,
    "skippedCount" INTEGER NOT NULL DEFAULT 0,
    "durationMs" INTEGER,
    "logsSummary" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "projectId" TEXT NOT NULL,
    "suiteId" TEXT,
    "repositoryId" TEXT,
    "releaseId" TEXT,
    "triggeredById" TEXT,

    CONSTRAINT "QaTestRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaTestResult" (
    "id" TEXT NOT NULL,
    "status" "QaExecutionStatus" NOT NULL DEFAULT 'PENDING',
    "durationMs" INTEGER,
    "notes" TEXT,
    "errorMessage" TEXT,
    "stackTrace" TEXT,
    "evidenceUrls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "aiFailureAnalysis" TEXT,
    "suspectedFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "executedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "runId" TEXT NOT NULL,
    "testCaseId" TEXT,
    "executedById" TEXT,

    CONSTRAINT "QaTestResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaDefect" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "severity" "QaDefectSeverity" NOT NULL DEFAULT 'MEDIUM',
    "status" "QaDefectStatus" NOT NULL DEFAULT 'OPEN',
    "reproductionSteps" TEXT,
    "stackTrace" TEXT,
    "aiRootCause" TEXT,
    "suspectedCommits" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "azureWorkItemId" INTEGER,
    "azureWorkItemUrl" TEXT,
    "githubIssueNumber" INTEGER,
    "githubIssueUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "moduleId" TEXT,
    "testCaseId" TEXT,
    "runId" TEXT,
    "resultId" TEXT,
    "repositoryId" TEXT,
    "reportedById" TEXT,

    CONSTRAINT "QaDefect_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "QaTestSuite_projectId_idx" ON "QaTestSuite"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "QaTestSuite_projectId_code_key" ON "QaTestSuite"("projectId", "code");

-- CreateIndex
CREATE INDEX "QaTestCase_projectId_lastStatus_idx" ON "QaTestCase"("projectId", "lastStatus");

-- CreateIndex
CREATE INDEX "QaTestCase_moduleId_idx" ON "QaTestCase"("moduleId");

-- CreateIndex
CREATE INDEX "QaTestCase_azureWorkItemId_idx" ON "QaTestCase"("azureWorkItemId");

-- CreateIndex
CREATE UNIQUE INDEX "QaTestCase_projectId_code_key" ON "QaTestCase"("projectId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "QaSuiteCase_suiteId_testCaseId_key" ON "QaSuiteCase"("suiteId", "testCaseId");

-- CreateIndex
CREATE INDEX "QaTestRun_projectId_startedAt_idx" ON "QaTestRun"("projectId", "startedAt" DESC);

-- CreateIndex
CREATE INDEX "QaTestRun_releaseId_idx" ON "QaTestRun"("releaseId");

-- CreateIndex
CREATE INDEX "QaTestResult_runId_status_idx" ON "QaTestResult"("runId", "status");

-- CreateIndex
CREATE INDEX "QaTestResult_testCaseId_idx" ON "QaTestResult"("testCaseId");

-- CreateIndex
CREATE INDEX "QaDefect_projectId_status_idx" ON "QaDefect"("projectId", "status");

-- CreateIndex
CREATE INDEX "QaDefect_severity_idx" ON "QaDefect"("severity");

-- CreateIndex
CREATE UNIQUE INDEX "QaDefect_projectId_code_key" ON "QaDefect"("projectId", "code");

-- AddForeignKey
ALTER TABLE "QaTestSuite" ADD CONSTRAINT "QaTestSuite_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestSuite" ADD CONSTRAINT "QaTestSuite_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestSuite" ADD CONSTRAINT "QaTestSuite_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestSuite" ADD CONSTRAINT "QaTestSuite_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestCase" ADD CONSTRAINT "QaTestCase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestCase" ADD CONSTRAINT "QaTestCase_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestCase" ADD CONSTRAINT "QaTestCase_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestCase" ADD CONSTRAINT "QaTestCase_azureWorkItemId_fkey" FOREIGN KEY ("azureWorkItemId") REFERENCES "AzureWorkItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestCase" ADD CONSTRAINT "QaTestCase_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaSuiteCase" ADD CONSTRAINT "QaSuiteCase_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "QaTestSuite"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaSuiteCase" ADD CONSTRAINT "QaSuiteCase_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES "QaTestCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestRun" ADD CONSTRAINT "QaTestRun_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestRun" ADD CONSTRAINT "QaTestRun_suiteId_fkey" FOREIGN KEY ("suiteId") REFERENCES "QaTestSuite"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestRun" ADD CONSTRAINT "QaTestRun_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestRun" ADD CONSTRAINT "QaTestRun_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "ProjectRelease"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestRun" ADD CONSTRAINT "QaTestRun_triggeredById_fkey" FOREIGN KEY ("triggeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestResult" ADD CONSTRAINT "QaTestResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES "QaTestRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestResult" ADD CONSTRAINT "QaTestResult_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES "QaTestCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestResult" ADD CONSTRAINT "QaTestResult_executedById_fkey" FOREIGN KEY ("executedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaDefect" ADD CONSTRAINT "QaDefect_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaDefect" ADD CONSTRAINT "QaDefect_moduleId_fkey" FOREIGN KEY ("moduleId") REFERENCES "PlatformModule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaDefect" ADD CONSTRAINT "QaDefect_testCaseId_fkey" FOREIGN KEY ("testCaseId") REFERENCES "QaTestCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaDefect" ADD CONSTRAINT "QaDefect_runId_fkey" FOREIGN KEY ("runId") REFERENCES "QaTestRun"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaDefect" ADD CONSTRAINT "QaDefect_resultId_fkey" FOREIGN KEY ("resultId") REFERENCES "QaTestResult"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaDefect" ADD CONSTRAINT "QaDefect_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaDefect" ADD CONSTRAINT "QaDefect_reportedById_fkey" FOREIGN KEY ("reportedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Seed QA RBAC permission keys idempotently
INSERT INTO "Permission" ("id", "key", "description", "module")
VALUES
  ('perm_qa_write', 'qa:write', 'Create and edit QA test suites, test cases, test runs, and defects.', 'qa'),
  ('perm_qa_approve', 'qa:approve', 'Approve QA quality gates, verify defects, and delete QA records.', 'qa')
ON CONFLICT ("key") DO UPDATE SET
  "description" = EXCLUDED."description",
  "module" = EXCLUDED."module";

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'qa:write'
WHERE r."name" IN ('Admin', 'Project Manager', 'Team Member')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id"
FROM "Role" r
JOIN "Permission" p ON p."key" = 'qa:approve'
WHERE r."name" IN ('Admin', 'Project Manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
