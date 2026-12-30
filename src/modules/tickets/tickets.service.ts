import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { buildAzureCsv } from '../ai/ai.service.js';
import {
  templateRequirementTypes,
  ticketTaskBlueprintsSchema,
  type GenerateTemplateTicketsDto,
  type UpdateTicketTemplateDto,
} from './dto/tickets.dto.js';
import {
  buildTemplateTickets,
  getDefaultBlueprints,
  requirementTypeLabel,
  type TaskBlueprint,
  type TemplateRequirementType,
} from './ticket-templates.js';

export interface TicketTemplateView {
  requirementType: TemplateRequirementType;
  label: string;
  defaultTasks: TaskBlueprint[];
  tasks: TaskBlueprint[];
  isCustomized: boolean;
  updatedAt: string | null;
}

function parseRequirementType(raw: string): TemplateRequirementType {
  if (!(templateRequirementTypes as readonly string[]).includes(raw)) {
    throw new BadRequestException(`Unsupported requirement type: ${raw}`);
  }
  return raw as TemplateRequirementType;
}

function parseSavedTasks(value: Prisma.JsonValue | undefined): TaskBlueprint[] | null {
  const parsed = ticketTaskBlueprintsSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

@Injectable()
export class TicketsService {
  constructor(private readonly prisma: PrismaService) {}

  async listTemplates(): Promise<TicketTemplateView[]> {
    const saved = await this.prisma.ticketTemplate.findMany();
    const byType = new Map(saved.map((row) => [row.requirementType, row]));

    return templateRequirementTypes.map((requirementType) => {
      const row = byType.get(requirementType);
      const defaultTasks = getDefaultBlueprints(requirementType);
      const customTasks = parseSavedTasks(row?.tasks);
      return {
        requirementType,
        label: requirementTypeLabel(requirementType),
        defaultTasks,
        tasks: customTasks ?? defaultTasks,
        isCustomized: Boolean(customTasks),
        updatedAt:
          customTasks && row?.updatedAt ? new Date(row.updatedAt).toISOString() : null,
      };
    });
  }

  async updateTemplate(
    rawRequirementType: string,
    dto: UpdateTicketTemplateDto,
  ): Promise<TicketTemplateView> {
    const requirementType = parseRequirementType(rawRequirementType);
    if (!dto.tasks.some((task) => task.layer === 'FE')) {
      throw new BadRequestException('Template must include at least one FE task.');
    }

    const saved = await this.prisma.ticketTemplate.upsert({
      where: { requirementType },
      update: { tasks: dto.tasks as unknown as Prisma.InputJsonValue },
      create: {
        requirementType,
        tasks: dto.tasks as unknown as Prisma.InputJsonValue,
      },
    });
    const defaultTasks = getDefaultBlueprints(requirementType);
    return {
      requirementType,
      label: requirementTypeLabel(requirementType),
      defaultTasks,
      tasks: dto.tasks,
      isCustomized: true,
      updatedAt: saved.updatedAt ? new Date(saved.updatedAt).toISOString() : null,
    };
  }

  async resetTemplate(rawRequirementType: string): Promise<TicketTemplateView> {
    const requirementType = parseRequirementType(rawRequirementType);
    await this.prisma.ticketTemplate.deleteMany({ where: { requirementType } });
    const defaultTasks = getDefaultBlueprints(requirementType);
    return {
      requirementType,
      label: requirementTypeLabel(requirementType),
      defaultTasks,
      tasks: defaultTasks,
      isCustomized: false,
      updatedAt: null,
    };
  }

  async generateFromTemplate(dto: GenerateTemplateTicketsDto) {
    const requirementType = dto.requirementType as TemplateRequirementType;
    const [project, azureConnection, savedTemplate] = await Promise.all([
      dto.projectId
        ? this.prisma.project.findUnique({
            where: { id: dto.projectId },
            select: { id: true, code: true, name: true },
          })
        : Promise.resolve(null),
      dto.azureConnectionId
        ? this.prisma.azureDevOpsConnection.findUnique({
            where: { id: dto.azureConnectionId },
            select: { organization: true, azureProject: true, projectId: true },
          })
        : Promise.resolve(null),
      this.prisma.ticketTemplate.findUnique({ where: { requirementType } }),
    ]);

    const customTasks = parseSavedTasks(savedTemplate?.tasks) ?? undefined;
    const areaPath = azureConnection?.azureProject || project?.name || 'Engineering';
    const code = dto.requirementCode?.trim() || 'REQ';
    const tickets = buildTemplateTickets(
      {
        code,
        title: dto.title,
        description: dto.description,
        requirementType,
        priority: dto.priority,
        acceptanceCriteria: dto.acceptanceCriteria,
        areaPath,
      },
      customTasks,
    );
    const csvContent = buildAzureCsv(tickets);
    const slug =
      (project?.code || azureConnection?.azureProject || 'tickets')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'tickets';
    const templateSource = customTasks ? 'saved' : 'built-in';

    return {
      model: 'template-engine',
      analysis: {
        summary: `Generated ${tickets.length} ticket(s) for "${dto.title}" using the ${templateSource} ${requirementTypeLabel(requirementType)} template (no AI).`,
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
