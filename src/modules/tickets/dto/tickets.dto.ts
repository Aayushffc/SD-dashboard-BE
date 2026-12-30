import { z } from 'zod';

export const templateRequirementTypes = [
  'FUNCTIONAL',
  'NON_FUNCTIONAL',
  'TECHNICAL',
  'SECURITY',
  'INFRASTRUCTURE',
  'INTEGRATION',
  'UX_UI',
] as const;

export const generateTemplateTicketsSchema = z.object({
  title: z.string().trim().min(3, 'Title must be at least 3 characters.').max(200),
  description: z
    .string()
    .trim()
    .min(5, 'Describe the requirement or scope (min 5 characters).')
    .max(4000),
  requirementType: z.enum(templateRequirementTypes).optional().default('FUNCTIONAL'),
  priority: z.coerce.number().int().min(1).max(4).optional().default(2),
  acceptanceCriteria: z.string().trim().max(4000).optional().default(''),
  requirementCode: z.string().trim().max(40).optional(),
  projectId: z.string().trim().min(1, 'Select a Project first.'),
  azureConnectionId: z.string().optional().nullable(),
});

export type GenerateTemplateTicketsDto = z.infer<typeof generateTemplateTicketsSchema>;

export const ticketTaskBlueprintSchema = z.object({
  layer: z.enum(['BE', 'FE', 'QA']),
  titlePattern: z.string().trim().min(3, 'Task title must be at least 3 characters.').max(240),
  descriptionPattern: z
    .string()
    .trim()
    .min(3, 'Task description must be at least 3 characters.')
    .max(2000),
  effort: z.coerce.number().int().min(1).max(40),
  tags: z.array(z.string().trim().min(1).max(30)).max(8).optional().default([]),
});

export const ticketTaskBlueprintsSchema = z
  .array(ticketTaskBlueprintSchema)
  .min(1, 'Add at least one task to the template.')
  .max(12, 'A template can have at most 12 tasks.');

export const ticketHierarchyBlueprintSchema = z.object({
  titlePattern: z
    .string()
    .trim()
    .min(3, 'Work item title must be at least 3 characters.')
    .max(240),
  descriptionPattern: z
    .string()
    .trim()
    .min(3, 'Work item description must be at least 3 characters.')
    .max(2000),
});

export const ticketTemplateBlueprintSchema = z.object({
  epic: ticketHierarchyBlueprintSchema,
  feature: ticketHierarchyBlueprintSchema,
  story: ticketHierarchyBlueprintSchema,
  tasks: ticketTaskBlueprintsSchema.refine((tasks) => tasks.some((task) => task.layer === 'FE'), {
    message: 'Template must include at least one FE task.',
  }),
});

export const updateTicketTemplateSchema = ticketTemplateBlueprintSchema;

export type UpdateTicketTemplateDto = z.infer<typeof updateTicketTemplateSchema>;
