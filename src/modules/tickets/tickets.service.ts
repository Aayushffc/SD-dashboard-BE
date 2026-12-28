import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { buildAzureCsv } from '../ai/ai.service.js';
import type { GenerateTemplateTicketsDto } from './dto/tickets.dto.js';
import {
  buildTemplateTickets,
  requirementTypeLabel,
  type TemplateRequirementType,
} from './ticket-templates.js';

@Injectable()
export class TicketsService {
  constructor(private readonly prisma: PrismaService) {}

  async listRequirements() {
    const priorityToNumber: Record<string, number> = {
      CRITICAL: 1,
      HIGH: 2,
      MEDIUM: 3,
      LOW: 4,
    };
    const rows = await this.prisma.requirement.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 200,
      select: {
        id: true,
        code: true,
        title: true,
        description: true,
        type: true,
        priority: true,
        acceptanceCriteria: true,
      },
    });
    return rows.map((row) => ({
      ...row,
      priorityLabel: row.priority,
      priority: priorityToNumber[row.priority] ?? 3,
    }));
  }

  async generateFromTemplate(dto: GenerateTemplateTicketsDto) {
    const [project, azureConnection] = await Promise.all([
      dto.projectId
        ? this.prisma.project.findUnique({
            where: { id: dto.projectId },
            select: { id: true, code: true, name: true },
          })
        : Promise.resolve(null),
      dto.azureConnectionId
        ? this.prisma.azureDevOpsConnection.findUnique({
            where: { id: dto.azureConnectionId },
            select: { organization: true, azureProject: true },
          })
        : Promise.resolve(null),
    ]);

    const areaPath = azureConnection?.azureProject || project?.name || 'Engineering';
    const code = dto.requirementCode?.trim() || 'REQ';
    const tickets = buildTemplateTickets({
      code,
      title: dto.title,
      description: dto.description,
      requirementType: dto.requirementType as TemplateRequirementType,
      priority: dto.priority,
      acceptanceCriteria: dto.acceptanceCriteria,
      strategy: dto.strategy,
      areaPath,
    });
    const csvContent = buildAzureCsv(tickets);
    const slug =
      (project?.code || azureConnection?.azureProject || 'tickets')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'tickets';

    return {
      model: 'template-engine',
      analysis: {
        summary: `Generated ${tickets.length} ticket(s) for "${dto.title}" using built-in ${requirementTypeLabel(dto.requirementType as TemplateRequirementType)} templates (no AI).`,
        affectedModules: project ? [project.code] : [],
        risksAndDependencies: [
          'Deterministic template output: review descriptions, estimates, and acceptance criteria before pushing to Azure Boards.',
        ],
        duplicateWarnings: [],
      },
      tickets,
      csvContent,
      fileName: `${slug}-template-tickets.csv`,
      contextSummary: {
        projectCode: project?.code ?? null,
        repoName: null,
        repoNames: [],
        codeTreeCount: 0,
        codeSnippetsCount: 0,
        docsCount: 0,
        azureProject: azureConnection
          ? `${azureConnection.organization}/${azureConnection.azureProject}`
          : null,
        existingWorkItemsChecked: 0,
        attachedFilesCount: 0,
        attachedFileNames: [],
      },
    };
  }
}
