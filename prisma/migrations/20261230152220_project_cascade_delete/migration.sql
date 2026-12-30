-- DropForeignKey
ALTER TABLE "AutomationRule" DROP CONSTRAINT "AutomationRule_projectId_fkey";

-- DropForeignKey
ALTER TABLE "ContentTemplate" DROP CONSTRAINT "ContentTemplate_projectId_fkey";

-- DropForeignKey
ALTER TABLE "DeliveryDestination" DROP CONSTRAINT "DeliveryDestination_projectId_fkey";

-- DropForeignKey
ALTER TABLE "DeliveryExecution" DROP CONSTRAINT "DeliveryExecution_projectId_fkey";

-- DropForeignKey
ALTER TABLE "DeliverySchedule" DROP CONSTRAINT "DeliverySchedule_projectId_fkey";

-- DropForeignKey
ALTER TABLE "ReleaseTemplate" DROP CONSTRAINT "ReleaseTemplate_projectId_fkey";

-- AddForeignKey
ALTER TABLE "ContentTemplate" ADD CONSTRAINT "ContentTemplate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryDestination" ADD CONSTRAINT "DeliveryDestination_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliverySchedule" ADD CONSTRAINT "DeliverySchedule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DeliveryExecution" ADD CONSTRAINT "DeliveryExecution_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReleaseTemplate" ADD CONSTRAINT "ReleaseTemplate_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
