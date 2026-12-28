-- Enable pgvector extension for Gemini 768-d semantic embeddings
CREATE EXTENSION IF NOT EXISTS vector;

-- CreateEnum
CREATE TYPE "RepoFileType" AS ENUM ('DOC', 'SOURCE', 'TEST', 'CONFIG', 'WORKFLOW', 'SCHEMA', 'OTHER');

-- CreateEnum
CREATE TYPE "CodeSymbolKind" AS ENUM ('FUNCTION', 'CLASS', 'METHOD', 'INTERFACE', 'ROUTE', 'MODEL', 'COMPONENT');

-- CreateEnum
CREATE TYPE "EmbeddingChunkType" AS ENUM ('CODE_SYMBOL', 'DOC_SECTION', 'TEST_FILE');

-- CreateEnum
CREATE TYPE "RepoIndexingStatus" AS ENUM ('IDLE', 'INDEXING', 'INDEXED', 'FAILED');

-- CreateEnum
CREATE TYPE "RepoDocSyncMode" AS ENUM ('READ_ONLY', 'LOCAL_ONLY', 'PR_BASED', 'RESTRICTED');

-- AlterTable
ALTER TABLE "GitHubPullRequest" ADD COLUMN     "changedFiles" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "changedFilesCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reviewCommentsCount" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "RepositoryConnection" ADD COLUMN     "docSyncMode" "RepoDocSyncMode" NOT NULL DEFAULT 'PR_BASED',
ADD COLUMN     "indexedBranch" TEXT,
ADD COLUMN     "indexedCommitSha" TEXT,
ADD COLUMN     "indexingError" TEXT,
ADD COLUMN     "indexingStatus" "RepoIndexingStatus" NOT NULL DEFAULT 'IDLE',
ADD COLUMN     "language" TEXT,
ADD COLUMN     "lastIndexedAt" TIMESTAMP(3),
ADD COLUMN     "visibility" TEXT;

-- CreateTable
CREATE TABLE "RepoIndexedFile" (
    "id" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "extension" TEXT NOT NULL DEFAULT '',
    "fileType" "RepoFileType" NOT NULL DEFAULT 'OTHER',
    "sha" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL DEFAULT 0,
    "lastCommitSha" TEXT,
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoIndexedFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoCodeSymbol" (
    "id" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "CodeSymbolKind" NOT NULL,
    "signature" TEXT,
    "routeMethod" TEXT,
    "routePath" TEXT,
    "startLine" INTEGER NOT NULL DEFAULT 1,
    "endLine" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "fileId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoCodeSymbol_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoFileDependency" (
    "id" TEXT NOT NULL,
    "rawImport" TEXT NOT NULL,
    "isTestLink" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sourceFileId" TEXT NOT NULL,
    "targetFileId" TEXT,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoFileDependency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoDocSection" (
    "id" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "heading" TEXT NOT NULL,
    "level" INTEGER NOT NULL DEFAULT 1,
    "startLine" INTEGER NOT NULL DEFAULT 1,
    "endLine" INTEGER NOT NULL DEFAULT 1,
    "content" TEXT NOT NULL,
    "codeSnippetsCount" INTEGER NOT NULL DEFAULT 0,
    "linkedPaths" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "brokenLinks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sourceCommitSha" TEXT,
    "isOutdated" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "fileId" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoDocSection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoEmbeddingChunk" (
    "id" TEXT NOT NULL,
    "chunkType" "EmbeddingChunkType" NOT NULL,
    "filePath" TEXT NOT NULL,
    "symbolName" TEXT,
    "startLine" INTEGER NOT NULL DEFAULT 1,
    "endLine" INTEGER NOT NULL DEFAULT 1,
    "commitSha" TEXT,
    "content" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "embedding" vector(768),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoEmbeddingChunk_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoBranch" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "isProtected" BOOLEAN NOT NULL DEFAULT false,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoBranch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoTag" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "commitSha" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepoIssue" (
    "id" TEXT NOT NULL,
    "issueNumber" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "author" TEXT,
    "labels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "commentsCount" INTEGER NOT NULL DEFAULT 0,
    "htmlUrl" TEXT NOT NULL,
    "body" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,

    CONSTRAINT "RepoIssue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "RepoIndexedFile_projectId_fileType_idx" ON "RepoIndexedFile"("projectId", "fileType");

-- CreateIndex
CREATE INDEX "RepoIndexedFile_repositoryId_isDeleted_idx" ON "RepoIndexedFile"("repositoryId", "isDeleted");

-- CreateIndex
CREATE UNIQUE INDEX "RepoIndexedFile_repositoryId_path_key" ON "RepoIndexedFile"("repositoryId", "path");

-- CreateIndex
CREATE INDEX "RepoCodeSymbol_repositoryId_kind_idx" ON "RepoCodeSymbol"("repositoryId", "kind");

-- CreateIndex
CREATE INDEX "RepoCodeSymbol_projectId_name_idx" ON "RepoCodeSymbol"("projectId", "name");

-- CreateIndex
CREATE INDEX "RepoCodeSymbol_fileId_idx" ON "RepoCodeSymbol"("fileId");

-- CreateIndex
CREATE INDEX "RepoFileDependency_repositoryId_isTestLink_idx" ON "RepoFileDependency"("repositoryId", "isTestLink");

-- CreateIndex
CREATE INDEX "RepoFileDependency_targetFileId_idx" ON "RepoFileDependency"("targetFileId");

-- CreateIndex
CREATE INDEX "RepoFileDependency_projectId_idx" ON "RepoFileDependency"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "RepoFileDependency_sourceFileId_rawImport_key" ON "RepoFileDependency"("sourceFileId", "rawImport");

-- CreateIndex
CREATE INDEX "RepoDocSection_repositoryId_isOutdated_idx" ON "RepoDocSection"("repositoryId", "isOutdated");

-- CreateIndex
CREATE INDEX "RepoDocSection_projectId_idx" ON "RepoDocSection"("projectId");

-- CreateIndex
CREATE INDEX "RepoDocSection_fileId_idx" ON "RepoDocSection"("fileId");

-- CreateIndex
CREATE INDEX "RepoEmbeddingChunk_repositoryId_chunkType_idx" ON "RepoEmbeddingChunk"("repositoryId", "chunkType");

-- CreateIndex
CREATE INDEX "RepoEmbeddingChunk_projectId_chunkType_idx" ON "RepoEmbeddingChunk"("projectId", "chunkType");

-- CreateIndex
CREATE INDEX "RepoEmbeddingChunk_contentHash_idx" ON "RepoEmbeddingChunk"("contentHash");

-- CreateIndex
CREATE INDEX "RepoEmbeddingChunk_repositoryId_filePath_idx" ON "RepoEmbeddingChunk"("repositoryId", "filePath");

-- CreateIndex
CREATE INDEX "RepoBranch_projectId_idx" ON "RepoBranch"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "RepoBranch_repositoryId_name_key" ON "RepoBranch"("repositoryId", "name");

-- CreateIndex
CREATE INDEX "RepoTag_projectId_idx" ON "RepoTag"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "RepoTag_repositoryId_name_key" ON "RepoTag"("repositoryId", "name");

-- CreateIndex
CREATE INDEX "RepoIssue_projectId_state_idx" ON "RepoIssue"("projectId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "RepoIssue_repositoryId_issueNumber_key" ON "RepoIssue"("repositoryId", "issueNumber");

-- AddForeignKey
ALTER TABLE "RepoIndexedFile" ADD CONSTRAINT "RepoIndexedFile_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoIndexedFile" ADD CONSTRAINT "RepoIndexedFile_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoCodeSymbol" ADD CONSTRAINT "RepoCodeSymbol_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "RepoIndexedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoCodeSymbol" ADD CONSTRAINT "RepoCodeSymbol_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoCodeSymbol" ADD CONSTRAINT "RepoCodeSymbol_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoFileDependency" ADD CONSTRAINT "RepoFileDependency_sourceFileId_fkey" FOREIGN KEY ("sourceFileId") REFERENCES "RepoIndexedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoFileDependency" ADD CONSTRAINT "RepoFileDependency_targetFileId_fkey" FOREIGN KEY ("targetFileId") REFERENCES "RepoIndexedFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoFileDependency" ADD CONSTRAINT "RepoFileDependency_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoFileDependency" ADD CONSTRAINT "RepoFileDependency_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoDocSection" ADD CONSTRAINT "RepoDocSection_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "RepoIndexedFile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoDocSection" ADD CONSTRAINT "RepoDocSection_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoDocSection" ADD CONSTRAINT "RepoDocSection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoEmbeddingChunk" ADD CONSTRAINT "RepoEmbeddingChunk_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoEmbeddingChunk" ADD CONSTRAINT "RepoEmbeddingChunk_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoBranch" ADD CONSTRAINT "RepoBranch_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoBranch" ADD CONSTRAINT "RepoBranch_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoTag" ADD CONSTRAINT "RepoTag_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoTag" ADD CONSTRAINT "RepoTag_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoIssue" ADD CONSTRAINT "RepoIssue_repositoryId_fkey" FOREIGN KEY ("repositoryId") REFERENCES "RepositoryConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepoIssue" ADD CONSTRAINT "RepoIssue_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- pgvector HNSW Cosine Index for fast semantic context retrieval
CREATE INDEX "RepoEmbeddingChunk_embedding_hnsw_idx" ON "RepoEmbeddingChunk" USING hnsw ("embedding" vector_cosine_ops);
