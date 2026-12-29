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

export const qaAutomationStatusValues = ['MANUAL', 'AUTOMATED', 'PLANNED'] as const;
export const qaExecutionStatusValues = [
  'PENDING',
  'RUNNING',
  'PASSED',
  'FAILED',
  'BLOCKED',
  'SKIPPED',
] as const;
export const qaSeverityValues = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export const qaDefectStatusValues = [
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
  'VERIFIED',
  'WONT_FIX',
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

export const createQaSuiteSchema = z.object({
  projectId: z.string().trim().min(1),
  code: z.string().trim().max(40).optional(),
  name: z.string().trim().min(2).max(160),
  description: z.string().trim().max(1500).optional().nullable(),
  suiteType: z.enum(qaTestTypeValues).optional().default('INTEGRATION'),
  repositoryId: z.string().trim().optional().nullable(),
  testCaseIds: z.array(z.string().trim().min(1)).optional(),
});

export const updateQaSuiteSchema = createQaSuiteSchema.partial().omit({ projectId: true });

export const testStepSchema = z.object({
  step: z.string().trim().min(1),
  expected: z.string().trim().optional().default(''),
});

export const createQaTestCaseSchema = z.object({
  projectId: z.string().trim().min(1),
  code: z.string().trim().max(40).optional(),
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().max(3000).optional().nullable(),
  preconditions: z.array(z.string().trim().min(1)).optional().default([]),
  steps: z.array(testStepSchema).optional().default([]),
  expectedResult: z.string().trim().min(2).max(2000),
  testData: z.string().trim().max(2000).optional().nullable(),
  priority: z.enum(qaSeverityValues).optional().default('MEDIUM'),
  severity: z.enum(qaSeverityValues).optional().default('MEDIUM'),
  testType: z.enum(qaTestTypeValues).optional().default('MANUAL'),
  automationStatus: z.enum(qaAutomationStatusValues).optional().default('MANUAL'),
  framework: z.string().trim().max(80).optional().nullable(),
  automatedFilePath: z.string().trim().max(300).optional().nullable(),
  versionTag: z.string().trim().max(80).optional().nullable(),
  branchName: z.string().trim().max(120).optional().nullable(),
  pullRequestNumber: z.number().int().positive().optional().nullable(),
  repositoryId: z.string().trim().optional().nullable(),
  azureWorkItemId: z.string().trim().optional().nullable(),
  suiteIds: z.array(z.string().trim().min(1)).optional(),
});

export const updateQaTestCaseSchema = createQaTestCaseSchema.partial().omit({ projectId: true });

export const aiGenerateQaPlanSchema = z.object({
  projectId: z.string().trim().min(1),
  repositoryId: z.string().trim().optional().nullable(),
  azureWorkItemId: z.string().trim().optional().nullable(),
  pullRequestNumber: z.number().int().positive().optional().nullable(),
  suiteId: z.string().trim().optional().nullable(),
  suiteName: z.string().trim().max(140).optional(),
  prompt: z.string().trim().max(3000).optional(),
  targetTypes: z.array(z.enum(qaTestTypeValues)).optional(),
});

export const manualResultInputSchema = z.object({
  testCaseId: z.string().trim().min(1),
  status: z.enum(qaExecutionStatusValues),
  durationMs: z.number().int().nonnegative().optional().nullable(),
  notes: z.string().trim().max(3000).optional().nullable(),
  errorMessage: z.string().trim().max(2000).optional().nullable(),
  stackTrace: z.string().trim().max(8000).optional().nullable(),
  evidenceUrls: z.array(z.string().trim().url()).optional().default([]),
});

export const createManualRunSchema = z.object({
  projectId: z.string().trim().min(1),
  name: z.string().trim().min(2).max(200).optional(),
  scopeType: z
    .enum(['CASE', 'SUITE', 'TICKET', 'PR', 'REGRESSION'])
    .optional()
    .default('SUITE'),
  scopeRef: z.string().trim().optional().nullable(),
  suiteId: z.string().trim().optional().nullable(),
  repositoryId: z.string().trim().optional().nullable(),
  releaseId: z.string().trim().optional().nullable(),
  branch: z.string().trim().optional().nullable(),
  environment: z.string().trim().max(100).optional().nullable(),
  results: z.array(manualResultInputSchema).min(1),
});

export const triggerCiTestRunSchema = z.object({
  projectId: z.string().trim().min(1),
  repositoryId: z.string().trim().min(1),
  workflowId: z.union([z.string().trim().min(1), z.number().int().positive()]),
  ref: z.string().trim().min(1).max(200),
  name: z.string().trim().max(200).optional(),
  suiteId: z.string().trim().optional().nullable(),
  releaseId: z.string().trim().optional().nullable(),
  scopeType: z
    .enum(['CASE', 'SUITE', 'TICKET', 'PR', 'REGRESSION'])
    .optional()
    .default('REGRESSION'),
  scopeRef: z.string().trim().optional().nullable(),
  environment: z.string().trim().max(100).optional().nullable(),
  inputs: z.record(z.string(), z.string()).optional(),
});

export const createQaDefectSchema = z.object({
  projectId: z.string().trim().min(1),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(5000),
  severity: z.enum(qaSeverityValues).optional().default('MEDIUM'),
  status: z.enum(qaDefectStatusValues).optional().default('OPEN'),
  reproductionSteps: z.string().trim().max(4000).optional().nullable(),
  stackTrace: z.string().trim().max(8000).optional().nullable(),
  testCaseId: z.string().trim().optional().nullable(),
  runId: z.string().trim().optional().nullable(),
  resultId: z.string().trim().optional().nullable(),
  repositoryId: z.string().trim().optional().nullable(),
});

export const updateQaDefectSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  description: z.string().trim().min(3).max(5000).optional(),
  severity: z.enum(qaSeverityValues).optional(),
  status: z.enum(qaDefectStatusValues).optional(),
  reproductionSteps: z.string().trim().max(4000).optional().nullable(),
});

export const pushDefectSchema = z.object({
  target: z.enum(['AZURE_DEVOPS', 'GITHUB']),
});

export const qaSignOffSchema = z.object({
  qaSignOffStatus: z.enum(['NOT_REQUESTED', 'PENDING', 'PASSED', 'FAILED']),
  qaSummary: z.string().trim().max(2000).optional().nullable(),
});

export const promoteDiscoveredTestsSchema = z.object({
  discoveredTestIds: z.array(z.string().trim().min(1)).min(1).max(100),
  suiteId: z.string().trim().optional().nullable(),
  mappingType: z
    .enum(['PRIMARY', 'UNIT', 'INTEGRATION', 'API', 'E2E', 'REGRESSION'])
    .optional(),
});

export const linkDiscoveredTestSchema = z.object({
  qaTestCaseId: z.string().trim().min(1),
  discoveredTestCaseId: z.string().trim().min(1),
  mappingType: z
    .enum(['PRIMARY', 'UNIT', 'INTEGRATION', 'API', 'E2E', 'REGRESSION'])
    .optional()
    .default('PRIMARY'),
});

export type UpdateTestProfileDto = z.infer<typeof updateTestProfileSchema>;
export type CreateQaSuiteDto = z.infer<typeof createQaSuiteSchema>;
export type UpdateQaSuiteDto = z.infer<typeof updateQaSuiteSchema>;
export type CreateQaTestCaseDto = z.infer<typeof createQaTestCaseSchema>;
export type UpdateQaTestCaseDto = z.infer<typeof updateQaTestCaseSchema>;
export type AiGenerateQaPlanDto = z.infer<typeof aiGenerateQaPlanSchema>;
export type CreateManualRunDto = z.infer<typeof createManualRunSchema>;
export type TriggerCiTestRunDto = z.infer<typeof triggerCiTestRunSchema>;
export type CreateQaDefectDto = z.infer<typeof createQaDefectSchema>;
export type UpdateQaDefectDto = z.infer<typeof updateQaDefectSchema>;
export type PushDefectDto = z.infer<typeof pushDefectSchema>;
export type QaSignOffDto = z.infer<typeof qaSignOffSchema>;
export type PromoteDiscoveredTestsDto = z.infer<typeof promoteDiscoveredTestsSchema>;
export type LinkDiscoveredTestDto = z.infer<typeof linkDiscoveredTestSchema>;
