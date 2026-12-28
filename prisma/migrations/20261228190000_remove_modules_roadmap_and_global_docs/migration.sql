-- Remove the retired platform module and roadmap data model.
DELETE FROM "ActivityLog"
WHERE "entityType" IN ('PlatformModule', 'Submodule', 'Milestone', 'Release')
   OR "action"::text IN (
     'MODULE_CREATED', 'MODULE_UPDATED', 'SUBMODULE_CREATED',
     'SUBMODULE_UPDATED', 'SUBMODULE_DELETED', 'ROADMAP_UPDATED',
     'MILESTONE_COMPLETED'
   );

DELETE FROM "Document" WHERE "projectId" IS NULL;

DELETE FROM "Permission"
WHERE "key" IN ('module:delete', 'roadmap:write');

ALTER TABLE "Requirement"
  DROP COLUMN "moduleId" CASCADE,
  DROP COLUMN "submoduleId" CASCADE;

ALTER TABLE "Task"
  DROP COLUMN "moduleId" CASCADE,
  DROP COLUMN "submoduleId" CASCADE,
  DROP COLUMN "milestoneId" CASCADE;

ALTER TABLE "Document" DROP COLUMN "moduleId" CASCADE;
ALTER TABLE "WorkflowProcess" DROP COLUMN "moduleId" CASCADE;
ALTER TABLE "Idea" DROP COLUMN "moduleId" CASCADE;
ALTER TABLE "Decision" DROP COLUMN "moduleId" CASCADE;
ALTER TABLE "ActivityLog" DROP COLUMN "moduleId" CASCADE;
ALTER TABLE "QaTestSuite" DROP COLUMN "moduleId" CASCADE;
ALTER TABLE "QaTestCase" DROP COLUMN "moduleId" CASCADE;
ALTER TABLE "QaDefect" DROP COLUMN "moduleId" CASCADE;

DROP TABLE "Milestone" CASCADE;
DROP TABLE "Submodule" CASCADE;
DROP TABLE "PlatformModule" CASCADE;
DROP TABLE "Release" CASCADE;

DROP TYPE "ModuleStatus";
DROP TYPE "ReleaseStatus";
DROP TYPE "MilestoneStatus";

ALTER TYPE "ActivityAction" RENAME TO "ActivityAction_old";
CREATE TYPE "ActivityAction" AS ENUM (
  'REQUIREMENT_CREATED', 'REQUIREMENT_UPDATED', 'TASK_CREATED', 'TASK_UPDATED',
  'TASK_COMPLETED', 'TASK_DELETED', 'DOCUMENTATION_CREATED',
  'DOCUMENTATION_UPDATED', 'DECISION_RECORDED', 'TEAM_MEMBER_UPDATED',
  'IDEA_CREATED', 'WORKFLOW_CREATED', 'DELIVERY_SCHEDULED', 'DELIVERY_SENT',
  'DELIVERY_FAILED', 'RELEASE_CREATED', 'RELEASE_PUBLISHED'
);
ALTER TABLE "ActivityLog"
  ALTER COLUMN "action" TYPE "ActivityAction"
  USING "action"::text::"ActivityAction";
DROP TYPE "ActivityAction_old";

ALTER TABLE "Document" ALTER COLUMN "projectId" SET NOT NULL;
ALTER TABLE "Document" DROP CONSTRAINT IF EXISTS "Document_projectId_fkey";
ALTER TABLE "Document"
  ADD CONSTRAINT "Document_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
