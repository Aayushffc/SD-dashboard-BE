-- DropForeignKey
ALTER TABLE "Attachment" DROP CONSTRAINT "Attachment_documentId_fkey";

-- DropForeignKey
ALTER TABLE "Attachment" DROP CONSTRAINT "Attachment_uploadedById_fkey";

-- DropForeignKey
ALTER TABLE "Decision" DROP CONSTRAINT "Decision_ownerId_fkey";

-- DropForeignKey
ALTER TABLE "Decision" DROP CONSTRAINT "Decision_requirementId_fkey";

-- DropForeignKey
ALTER TABLE "Document" DROP CONSTRAINT "Document_requirementId_fkey";

-- DropForeignKey
ALTER TABLE "Idea" DROP CONSTRAINT "Idea_authorId_fkey";

-- DropForeignKey
ALTER TABLE "Idea" DROP CONSTRAINT "Idea_convertedRequirementId_fkey";

-- DropForeignKey
ALTER TABLE "Requirement" DROP CONSTRAINT "Requirement_ownerId_fkey";

-- DropForeignKey
ALTER TABLE "Session" DROP CONSTRAINT "Session_userId_fkey";

-- DropForeignKey
ALTER TABLE "Task" DROP CONSTRAINT "Task_assigneeId_fkey";

-- DropForeignKey
ALTER TABLE "Task" DROP CONSTRAINT "Task_parentTaskId_fkey";

-- DropForeignKey
ALTER TABLE "Task" DROP CONSTRAINT "Task_requirementId_fkey";

-- DropForeignKey
ALTER TABLE "WorkflowProcess" DROP CONSTRAINT "WorkflowProcess_ownerId_fkey";

-- AlterTable
ALTER TABLE "Document" DROP COLUMN "requirementId";

-- DropTable
DROP TABLE "Attachment";

-- DropTable
DROP TABLE "Decision";

-- DropTable
DROP TABLE "Idea";

-- DropTable
DROP TABLE "Requirement";

-- DropTable
DROP TABLE "Session";

-- DropTable
DROP TABLE "Task";

-- DropTable
DROP TABLE "VerificationToken";

-- DropTable
DROP TABLE "WorkflowProcess";

-- DropEnum
DROP TYPE "DecisionStatus";

-- DropEnum
DROP TYPE "IdeaStatus";

-- DropEnum
DROP TYPE "Priority";

-- DropEnum
DROP TYPE "RequirementStatus";

-- DropEnum
DROP TYPE "RequirementType";

-- DropEnum
DROP TYPE "StorageProvider";

-- DropEnum
DROP TYPE "TaskHierarchyType";

-- DropEnum
DROP TYPE "TaskStatus";

-- DropEnum
DROP TYPE "WorkflowStatus";
