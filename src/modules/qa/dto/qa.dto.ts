import { z } from 'zod';

export const qaTestTypeValues = [
  'UNIT',
  'INTEGRATION',
  'API',
  'E2E',
  'UI',
  'MOBILE',
  'PERFORMANCE',
  'SECURITY',
  'MANUAL',
  'CODE_QUALITY',
] as const;

export const qaExecutionStatusValues = [
  'PENDING',
  'RUNNING',
  'PASSED',
  'FAILED',
  'BLOCKED',
  'SKIPPED',
] as const;

export const aiGenerateQaPlanSchema = z.object({
  projectId: z.string().trim().min(1),
  repositoryId: z.string().trim().optional().nullable(),
  azureWorkItemId: z.string().trim().optional().nullable(),
  pullRequestNumber: z.number().int().positive().optional().nullable(),
  prompt: z.string().trim().max(3000).optional(),
  targetTypes: z.array(z.enum(qaTestTypeValues)).optional(),
});

export const triggerCiTestRunSchema = z.object({
  projectId: z.string().trim().min(1),
  repositoryId: z.string().trim().min(1),
  workflowId: z.union([z.string().trim().min(1), z.number().int().positive()]),
  ref: z.string().trim().min(1).max(200),
  name: z.string().trim().max(200).optional(),
  releaseId: z.string().trim().optional().nullable(),
  scopeType: z
    .enum(['PR', 'RELEASE', 'REGRESSION', 'SMOKE'])
    .optional()
    .default('REGRESSION'),
  scopeRef: z.string().trim().optional().nullable(),
  environment: z.string().trim().max(100).optional().nullable(),
  inputs: z.record(z.string(), z.string()).optional(),
});

export const createIssueFromResultSchema = z.object({
  target: z.enum(['AZURE_DEVOPS', 'GITHUB']),
});

export type AiGenerateQaPlanDto = z.infer<typeof aiGenerateQaPlanSchema>;
export type TriggerCiTestRunDto = z.infer<typeof triggerCiTestRunSchema>;
export type CreateIssueFromResultDto = z.infer<typeof createIssueFromResultSchema>;
