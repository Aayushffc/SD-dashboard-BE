-- AlterTable
ALTER TABLE "QaTestResult" ADD COLUMN     "failureClusterKey" TEXT,
ADD COLUMN     "suiteName" TEXT,
ADD COLUMN     "testFilePath" TEXT,
ADD COLUMN     "testTitle" TEXT;

-- AlterTable
ALTER TABLE "QaTestRun" ADD COLUMN     "artifactsJson" JSONB,
ADD COLUMN     "errorCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "executionStatus" TEXT,
ADD COLUMN     "jobsJson" JSONB,
ADD COLUMN     "reportProcessingStatus" TEXT,
ADD COLUMN     "resultStatus" TEXT;

-- CreateIndex
CREATE INDEX "QaTestRun_repositoryId_githubRunId_idx" ON "QaTestRun"("repositoryId", "githubRunId");
