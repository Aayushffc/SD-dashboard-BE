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

export const templateStrategies = ['FULL_TREE', 'STORY_TASKS', 'SINGLE'] as const;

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
  strategy: z.enum(templateStrategies).optional().default('FULL_TREE'),
  requirementCode: z.string().trim().max(40).optional(),
  projectId: z.string().optional().nullable(),
  azureConnectionId: z.string().optional().nullable(),
});

export type GenerateTemplateTicketsDto = z.infer<typeof generateTemplateTicketsSchema>;
