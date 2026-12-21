import { z } from 'zod';

export const moduleStatusEnum = z.enum([
  'PROPOSED',
  'PLANNED',
  'IN_PROGRESS',
  'IN_REVIEW',
  'COMPLETED',
  'ON_HOLD',
]);

export const priorityEnum = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);

export const moduleSchema = z.object({
  code: z.string().trim().min(2).max(20),
  name: z.string().trim().min(2).max(120),
  shortDescription: z.string().trim().min(5).max(300),
  description: z.string().trim().min(5),
  purpose: z.string().trim().min(5),
  objectives: z.string().trim().optional().nullable(),
  status: moduleStatusEnum,
  priority: priorityEnum,
  progress: z.coerce.number().int().min(0).max(100),
  ownerId: z.string().optional().nullable(),
  releaseId: z.string().optional().nullable(),
});

export const moduleQuickFieldsSchema = z.object({
  status: moduleStatusEnum.optional(),
  priority: priorityEnum.optional(),
  progress: z.coerce.number().int().min(0).max(100).optional(),
});

export const moduleTechnicalSchema = z.object({
  architectureNotes: z.string().optional().nullable(),
  technicalConsiderations: z.string().optional().nullable(),
  dependenciesNote: z.string().optional().nullable(),
  integrationRequirements: z.string().optional().nullable(),
  implementationNotes: z.string().optional().nullable(),
});

export const functionalityItemSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(2).max(500),
  expectedOutcome: z.string().trim().max(300).optional().default(''),
  status: z.string().trim().min(2).max(40),
});

export const functionalitiesListSchema = z.object({
  items: z.array(functionalityItemSchema),
});

export const submoduleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().min(2).max(500),
  status: moduleStatusEnum,
  priority: priorityEnum,
  progress: z.coerce.number().int().min(0).max(100),
});

export const moduleRequirementSchema = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().trim().min(5),
  type: z.enum([
    'FUNCTIONAL',
    'NON_FUNCTIONAL',
    'TECHNICAL',
    'SECURITY',
    'INFRASTRUCTURE',
    'INTEGRATION',
    'UX_UI',
  ]),
  priority: priorityEnum,
  acceptanceCriteria: z.string().optional().nullable(),
});

export const moduleTaskSchema = z.object({
  title: z.string().trim().min(3).max(150),
  description: z.string().optional().nullable(),
  priority: priorityEnum,
  status: z.enum(['BACKLOG', 'PLANNED', 'IN_PROGRESS', 'IN_REVIEW', 'COMPLETED']),
  assigneeId: z.string().optional().nullable(),
});

export const moduleDecisionSchema = z.object({
  title: z.string().trim().min(3).max(150),
  topic: z.string().trim().min(2).max(100),
  description: z.string().trim().min(5),
  proposedSolution: z.string().optional().nullable(),
  status: z.enum([
    'PROPOSED',
    'UNDER_DISCUSSION',
    'APPROVED',
    'REJECTED',
    'SUPERSEDED',
  ]),
});

export type ModuleDto = z.infer<typeof moduleSchema>;
export type ModuleQuickFieldsDto = z.infer<typeof moduleQuickFieldsSchema>;
export type ModuleTechnicalDto = z.infer<typeof moduleTechnicalSchema>;
export type FunctionalitiesListDto = z.infer<typeof functionalitiesListSchema>;
export type SubmoduleDto = z.infer<typeof submoduleSchema>;
export type ModuleRequirementDto = z.infer<typeof moduleRequirementSchema>;
export type ModuleTaskDto = z.infer<typeof moduleTaskSchema>;
export type ModuleDecisionDto = z.infer<typeof moduleDecisionSchema>;
