-- CreateEnum
CREATE TYPE "DocSyncStatus" AS ENUM ('LOCAL', 'SYNCED', 'MODIFIED', 'PR_OPEN', 'MERGED', 'CONFLICT');

-- CreateEnum
CREATE TYPE "PrRiskLevel" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- DropIndex
DROP INDEX "RepoEmbeddingChunk_embedding_hnsw_idx";

-- AlterTable
ALTER TABLE "Document" ADD COLUMN     "branch" TEXT,
ADD COLUMN     "filePath" TEXT,
ADD COLUMN     "importedContent" TEXT,
ADD COLUMN     "lastSyncedHash" TEXT,
ADD COLUMN     "prBranch" TEXT,
ADD COLUMN     "prNumber" INTEGER,
ADD COLUMN     "prUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "prUrl" TEXT,
ADD COLUMN     "repositoryId" TEXT,
ADD COLUMN     "sourceCommitSha" TEXT,
ADD COLUMN     "syncStatus" "DocSyncStatus" NOT NULL DEFAULT 'LOCAL';

-- AlterTable
ALTER TABLE "GitHubPullRequest" ADD COLUMN     "affectedModules" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "analysisSummary" TEXT,
ADD COLUMN     "analyzedAt" TIMESTAMP(3),
ADD COLUMN     "commitsJson" JSONB,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "existingTests" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "recommendedTests" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "relatedDocs" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "riskLevel" "PrRiskLevel";

-- CreateTable
CREATE TABLE "RepoCommit" (
    "id" TEXT NOT NULL,
    "sha" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "author" TEXT,
    "authorEmail" TEXT,
    "branch" TEXT,
    "htmlUrl" TEXT NOT NULL,
    "committedAt" TIMESTAMP(3),
    "changedFilesCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoCommit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoTestProfile" (
    "id" TEXT NOT NULL,
    "frameworks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "packageManager" TEXT,
    "scriptsJson" JSONB,
    "dependenciesJson" JSONB,
    "testFilesCount" INTEGER NOT NULL DEFAULT 0,
    "testDirectories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "configFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "ciWorkflows" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requiredServices" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoTestProfile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RepoCommit_repositoryId_committedAt_idx" ON "RepoCommit"("repositoryId", "committedAt" DESC);

-- CreateIndex
CREATE INDEX "RepoCommit_projectId_idx" ON "RepoCommit"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "RepoCommit_repositoryId_sha_key" ON "RepoCommit"("repositoryId", "sha");

-- CreateIndex
CREATE UNIQUE INDEX "RepoTestProfile_repositoryId_key" ON "RepoTestProfile"("repositoryId");

-- CreateIndex
CREATE INDEX "RepoTestProfile_projectId_idx" ON "RepoTestProfile"("projectId");

-- CreateIndex
CREATE INDEX "Document_repositoryId_filePath_idx" ON "Document"("repositoryId", "filePath");

-- AddForeignKey
ALTER TABLE "Document" ADD CONSTRAINT "Document_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoCommit" ADD CONSTRAINT "RepoCommit_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoCommit" ADD CONSTRAINT "RepoCommit_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoTestProfile" ADD CONSTRAINT "RepoTestProfile_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoTestProfile" ADD CONSTRAINT "RepoTestProfile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
