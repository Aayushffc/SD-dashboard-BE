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

export const updateTestProfileSchema = z.object({
  languages: z.array(z.string().trim().min(1)).optional(),
  frameworks: z.array(z.string().trim().min(1)).optional(),
  packageManager: z.string().trim().max(60).optional().nullable(),
  runtimeVersions: z.string().trim().max(200).optional().nullable(),
  testCommands: z.record(z.string(), z.string()).optional(),
  testDirectories: z.array(z.string().trim().min(1)).optional(),
  configFiles: z.array(z.string().trim().min(1)).optional(),
  ciWorkflows: z.array(z.string().trim().min(1)).optional(),
  envExampleVars: z.array(z.string().trim().min(1)).optional(),
  requiredServices: z.array(z.string().trim().min(1)).optional(),
  setupInstructions: z.string().trim().max(3000).optional().nullable(),
  cleanupInstructions: z.string().trim().max(3000).optional().nullable(),
  testEnvironments: z.array(z.string().trim().min(1)).optional(),
  reportFormats: z.array(z.string().trim().min(1)).optional(),
  knownLimitations: z.string().trim().max(2000).optional().nullable(),
  isVerified: z.boolean().optional(),
});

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

export const qaSignOffSchema = z.object({
  qaSignOffStatus: z.enum(['NOT_REQUESTED', 'PENDING', 'PASSED', 'FAILED']),
  qaSummary: z.string().trim().max(2000).optional().nullable(),
});

export type UpdateTestProfileDto = z.infer<typeof updateTestProfileSchema>;
export type AiGenerateQaPlanDto = z.infer<typeof aiGenerateQaPlanSchema>;
export type TriggerCiTestRunDto = z.infer<typeof triggerCiTestRunSchema>;
export type CreateIssueFromResultDto = z.infer<typeof createIssueFromResultSchema>;
export type QaSignOffDto = z.infer<typeof qaSignOffSchema>;
