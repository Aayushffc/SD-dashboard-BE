-- CreateEnum
CREATE TYPE "DiscoveredTestModifier" AS ENUM ('NORMAL', 'SKIPPED', 'FOCUSED', 'TODO', 'DISABLED');

-- CreateEnum
CREATE TYPE "QaAutomationMappingType" AS ENUM ('PRIMARY', 'UNIT', 'INTEGRATION', 'API', 'E2E', 'REGRESSION');

-- AlterTable
ALTER TABLE "QaTestResult" ADD COLUMN     "discoveredTestCaseId" TEXT;

-- CreateTable
CREATE TABLE "DiscoveredTestCase" (
    "id" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "currentTitle" TEXT NOT NULL,
    "currentFilePath" TEXT NOT NULL,
    "currentSuitePath" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fullTitle" TEXT NOT NULL,
    "framework" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "frameworkConfidence" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "testCategory" "QaTestType" NOT NULL DEFAULT 'UNIT',
    "currentModifier" "DiscoveredTestModifier" NOT NULL DEFAULT 'NORMAL',
    "currentLineNumber" INTEGER,
    "currentEndLine" INTEGER,
    "lastSeenBranch" TEXT NOT NULL DEFAULT 'main',
    "lastSeenCommitSha" TEXT,
    "isParameterized" BOOLEAN NOT NULL DEFAULT false,
    "lastDiscoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "projectId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,

    CONSTRAINT "DiscoveredTestCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscoveredTestCaseVersion" (
    "id" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "branch" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL DEFAULT '',
    "title" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "suitePath" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "fullTitle" TEXT NOT NULL,
    "framework" TEXT NOT NULL DEFAULT 'UNKNOWN',
    "testCategory" "QaTestType" NOT NULL DEFAULT 'UNIT',
    "lineNumber" INTEGER,
    "endLine" INTEGER,
    "modifier" "DiscoveredTestModifier" NOT NULL DEFAULT 'NORMAL',
    "isLatestOnBranch" BOOLEAN NOT NULL DEFAULT true,
    "isDeletedInBranch" BOOLEAN NOT NULL DEFAULT false,
    "discoveredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "discoveredTestCaseId" TEXT NOT NULL,

    CONSTRAINT "DiscoveredTestCaseVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaTestAutomationMapping" (
    "id" TEXT NOT NULL,
    "mappingType" "QaAutomationMappingType" NOT NULL DEFAULT 'PRIMARY',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "qaTestCaseId" TEXT NOT NULL,
    "discoveredTestCaseId" TEXT NOT NULL,

    CONSTRAINT "QaTestAutomationMapping_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DiscoveredTestCase_projectId_testCategory_idx" ON "DiscoveredTestCase"("projectId", "testCategory");

-- CreateIndex
CREATE INDEX "DiscoveredTestCase_repositoryId_currentFilePath_idx" ON "DiscoveredTestCase"("repositoryId", "currentFilePath");

-- CreateIndex
CREATE INDEX "DiscoveredTestCase_repositoryId_framework_idx" ON "DiscoveredTestCase"("repositoryId", "framework");

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredTestCase_repositoryId_externalKey_key" ON "DiscoveredTestCase"("repositoryId", "externalKey");

-- CreateIndex
CREATE INDEX "DiscoveredTestCaseVersion_repositoryId_branch_isLatestOnBra_idx" ON "DiscoveredTestCaseVersion"("repositoryId", "branch", "isLatestOnBranch", "isDeletedInBranch");

-- CreateIndex
CREATE INDEX "DiscoveredTestCaseVersion_discoveredTestCaseId_branch_disco_idx" ON "DiscoveredTestCaseVersion"("discoveredTestCaseId", "branch", "discoveredAt" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "DiscoveredTestCaseVersion_discoveredTestCaseId_branch_commi_key" ON "DiscoveredTestCaseVersion"("discoveredTestCaseId", "branch", "commitSha");

-- CreateIndex
CREATE INDEX "QaTestAutomationMapping_qaTestCaseId_idx" ON "QaTestAutomationMapping"("qaTestCaseId");

-- CreateIndex
CREATE INDEX "QaTestAutomationMapping_discoveredTestCaseId_idx" ON "QaTestAutomationMapping"("discoveredTestCaseId");

-- CreateIndex
CREATE UNIQUE INDEX "QaTestAutomationMapping_qaTestCaseId_discoveredTestCaseId_key" ON "QaTestAutomationMapping"("qaTestCaseId", "discoveredTestCaseId");

-- CreateIndex
CREATE INDEX "QaTestResult_discoveredTestCaseId_idx" ON "QaTestResult"("discoveredTestCaseId");

-- AddForeignKey
ALTER TABLE "QaTestResult" ADD CONSTRAINT "QaTestResult_discoveredTestCaseId_fkey" FOREIGN KEY ("discoveredTestCaseId") REFERENCES "DiscoveredTestCase"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveredTestCase" ADD CONSTRAINT "DiscoveredTestCase_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveredTestCase" ADD CONSTRAINT "DiscoveredTestCase_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DiscoveredTestCaseVersion" ADD CONSTRAINT "DiscoveredTestCaseVersion_discoveredTestCaseId_fkey" FOREIGN KEY ("discoveredTestCaseId") REFERENCES "DiscoveredTestCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestAutomationMapping" ADD CONSTRAINT "QaTestAutomationMapping_qaTestCaseId_fkey" FOREIGN KEY ("qaTestCaseId") REFERENCES "QaTestCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaTestAutomationMapping" ADD CONSTRAINT "QaTestAutomationMapping_discoveredTestCaseId_fkey" FOREIGN KEY ("discoveredTestCaseId") REFERENCES "DiscoveredTestCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
