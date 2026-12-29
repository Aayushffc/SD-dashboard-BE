-- AlterTable
ALTER TABLE "RepositoryConnection"
ADD COLUMN IF NOT EXISTS "autoReleaseDestinationIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
