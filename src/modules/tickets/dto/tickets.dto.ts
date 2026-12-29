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
