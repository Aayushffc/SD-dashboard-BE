-- DropForeignKey
ALTER TABLE "QaDefect" DROP CONSTRAINT "QaDefect_projectId_fkey";

-- DropForeignKey
ALTER TABLE "QaDefect" DROP CONSTRAINT "QaDefect_reportedById_fkey";

-- DropForeignKey
ALTER TABLE "QaDefect" DROP CONSTRAINT "QaDefect_repositoryId_fkey";

-- DropForeignKey
ALTER TABLE "QaDefect" DROP CONSTRAINT "QaDefect_resultId_fkey";

-- DropForeignKey
ALTER TABLE "QaDefect" DROP CONSTRAINT "QaDefect_runId_fkey";

-- DropForeignKey
ALTER TABLE "QaDefect" DROP CONSTRAINT "QaDefect_testCaseId_fkey";

-- DropForeignKey
ALTER TABLE "QaSuiteCase" DROP CONSTRAINT "QaSuiteCase_suiteId_fkey";

-- DropForeignKey
ALTER TABLE "QaSuiteCase" DROP CONSTRAINT "QaSuiteCase_testCaseId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestAutomationMapping" DROP CONSTRAINT "QaTestAutomationMapping_discoveredTestCaseId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestAutomationMapping" DROP CONSTRAINT "QaTestAutomationMapping_qaTestCaseId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestCase" DROP CONSTRAINT "QaTestCase_azureWorkItemId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestCase" DROP CONSTRAINT "QaTestCase_createdById_fkey";

-- DropForeignKey
ALTER TABLE "QaTestCase" DROP CONSTRAINT "QaTestCase_projectId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestCase" DROP CONSTRAINT "QaTestCase_repositoryId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestResult" DROP CONSTRAINT "QaTestResult_testCaseId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestRun" DROP CONSTRAINT "QaTestRun_suiteId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestSuite" DROP CONSTRAINT "QaTestSuite_createdById_fkey";

-- DropForeignKey
ALTER TABLE "QaTestSuite" DROP CONSTRAINT "QaTestSuite_projectId_fkey";

-- DropForeignKey
ALTER TABLE "QaTestSuite" DROP CONSTRAINT "QaTestSuite_repositoryId_fkey";

-- DropIndex
DROP INDEX "QaTestResult_testCaseId_idx";

-- AlterTable
ALTER TABLE "QaTestResult" DROP COLUMN "testCaseId",
ADD COLUMN     "externalIssueLabel" TEXT,
ADD COLUMN     "externalIssueUrl" TEXT;

-- AlterTable
ALTER TABLE "QaTestRun" DROP COLUMN "executionMode",
DROP COLUMN "suiteId",
ALTER COLUMN "scopeType" SET DEFAULT 'REGRESSION';

-- DropTable
DROP TABLE "QaDefect";

-- DropTable
DROP TABLE "QaSuiteCase";

-- DropTable
DROP TABLE "QaTestAutomationMapping";

-- DropTable
DROP TABLE "QaTestCase";

-- DropTable
DROP TABLE "QaTestSuite";

-- DropEnum
DROP TYPE "QaAutomationMappingType";

-- DropEnum
DROP TYPE "QaAutomationStatus";

-- DropEnum
DROP TYPE "QaDefectSeverity";

-- DropEnum
DROP TYPE "QaDefectStatus";

-- DropEnum
DROP TYPE "QaExecutionMode";
