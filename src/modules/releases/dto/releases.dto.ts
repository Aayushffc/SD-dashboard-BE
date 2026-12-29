import { z } from 'zod';

export const projectReleaseTypeEnum = z.enum([
  'MAJOR',
  'MINOR',
  'PATCH',
  'HOTFIX',
  'BETA',
  'INTERNAL',
]);

export const projectReleaseEnvironmentEnum = z.enum([
  'DEVELOPMENT',
  'STAGING',
  'PRODUCTION',
  'INTERNAL',
]);

export const projectReleaseStatusEnum = z.enum([
  'DRAFT',
  'COLLECTING_CHANGES',
  'NOTES_GENERATED',
  'UNDER_REVIEW',
  'APPROVED',
  'READY_TO_PUBLISH',
  'PUBLISHED',
  'PARTIALLY_PUBLISHED',
  'ARCHIVED',
]);

export const deploymentStateEnum = z.enum([
  'NOT_DEPLOYED',
  'DEPLOYING',
  'DEPLOYED',
  'FAILED',
]);

export const qaSignOffStatusEnum = z.enum([
  'NOT_REQUESTED',
  'PENDING',
  'PASSED',
  'FAILED',
]);

export const releaseChangeCategoryEnum = z.enum([
  'NEW_FEATURES',
  'IMPROVEMENTS',
  'BUG_FIXES',
  'PERFORMANCE',
  'SECURITY',
  'INFRASTRUCTURE',
  'BREAKING_CHANGES',
  'DEPRECATED',
  'KNOWN_ISSUES',
  'INTERNAL_CHANGES',
]);

export const releaseNoteAudienceEnum = z.enum([
  'TECHNICAL',
  'BUSINESS',
  'USER_FACING',
  'INTERNAL',
  'EXECUTIVE',
]);

export const releaseNoteVisibilityEnum = z.enum(['INTERNAL_ONLY', 'PUBLIC']);

export const createReleaseSchema = z.object({
  projectId: z.string().trim().min(1, 'Project is required'),
  name: z.string().trim().min(2, 'Release name is required').max(140),
  version: z.string().trim().min(1, 'Version is required').max(60),
  releaseType: projectReleaseTypeEnum.default('MINOR'),
  environment: projectReleaseEnvironmentEnum.default('PRODUCTION'),
  repositoryId: z.string().trim().optional().nullable(),
  sourceBranch: z.string().trim().max(120).optional().nullable(),
  previousVersion: z.string().trim().max(60).optional().nullable(),
  previousReleaseId: z.string().trim().optional().nullable(),
  targetTag: z.string().trim().max(120).optional().nullable(),
  commitRange: z.string().trim().max(120).optional().nullable(),
  plannedDate: z.string().datetime().optional().nullable(),
  autoCollect: z.boolean().default(true),
});

export const updateReleaseSchema = z.object({
  name: z.string().trim().min(2).max(140).optional(),
  version: z.string().trim().min(1).max(60).optional(),
  releaseType: projectReleaseTypeEnum.optional(),
  environment: projectReleaseEnvironmentEnum.optional(),
  status: projectReleaseStatusEnum.optional(),
  deploymentStatus: deploymentStateEnum.optional(),
  qaSignOffStatus: qaSignOffStatusEnum.optional(),
  qaSummary: z.string().trim().max(1500).optional().nullable(),
  linkedRequirements: z.array(z.string().trim().min(1)).optional(),
  repositoryId: z.string().trim().optional().nullable(),
  sourceBranch: z.string().trim().max(120).optional().nullable(),
  previousVersion: z.string().trim().max(60).optional().nullable(),
  targetTag: z.string().trim().max(120).optional().nullable(),
  commitRange: z.string().trim().max(120).optional().nullable(),
  buildNumber: z.string().trim().max(80).optional().nullable(),
  deploymentUrl: z.string().trim().max(300).optional().nullable(),
  plannedDate: z.string().datetime().optional().nullable(),
  deployedAt: z.string().datetime().optional().nullable(),
});

export const collectChangesSchema = z.object({
  baseRef: z.string().trim().max(120).optional().nullable(),
  headRef: z.string().trim().max(120).optional().nullable(),
  includeGitHub: z.boolean().default(true),
  includeAzure: z.boolean().default(true),
});

export const addManualChangeSchema = z.object({
  title: z.string().trim().min(2, 'Change title is required').max(200),
  description: z.string().trim().max(1500).optional().nullable(),
  category: releaseChangeCategoryEnum.default('IMPROVEMENTS'),
  visibility: releaseNoteVisibilityEnum.default('INTERNAL_ONLY'),
  externalRef: z.string().trim().max(80).optional().nullable(),
});

export const updateChangeSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  description: z.string().trim().max(1500).optional().nullable(),
  category: releaseChangeCategoryEnum.optional(),
  visibility: releaseNoteVisibilityEnum.optional(),
  isExcluded: z.boolean().optional(),
});

export const generateNotesSchema = z.object({
  audience: releaseNoteAudienceEnum.default('INTERNAL'),
  templateId: z.string().trim().optional().nullable(),
  customInstructions: z.string().trim().max(800).optional().nullable(),
});

export const updateNoteSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  summary: z.string().trim().max(2000).optional(),
  markdownContent: z.string().trim().min(2, 'Release note content cannot be empty'),
  visibility: releaseNoteVisibilityEnum.optional(),
  changeSummary: z.string().trim().max(240).optional().nullable(),
});

export const rewriteNoteSchema = z.object({
  mode: z.enum([
    'make_technical',
    'make_user_friendly',
    'shorten',
    'expand',
    'executive_summary',
  ]),
  selectedText: z.string().trim().optional().nullable(),
});

export const approvalDecisionSchema = z.object({
  decision: z.enum(['APPROVED', 'REJECTED', 'CHANGES_REQUESTED']),
  comment: z.string().trim().max(1000).optional().nullable(),
  noteId: z.string().trim().optional().nullable(),
});

export const publishReleaseSchema = z.object({
  audience: releaseNoteAudienceEnum.default('INTERNAL'),
  publishToChangelog: z.boolean().default(true),
  publishToGitHub: z.boolean().default(false),
  githubDraft: z.boolean().default(false),
  githubPrerelease: z.boolean().default(false),
  destinationIds: z.array(z.string().trim().min(1)).default([]),
  forceRepublish: z.boolean().default(false),
  scheduledFor: z.string().datetime().optional().nullable(),
  timezone: z.string().trim().default('Asia/Kolkata'),
});

export const createReleaseTemplateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional().nullable(),
  releaseType: projectReleaseTypeEnum.optional().nullable(),
  defaultAudience: releaseNoteAudienceEnum.default('INTERNAL'),
  categories: z.array(releaseChangeCategoryEnum).default([
    'NEW_FEATURES',
    'IMPROVEMENTS',
    'BUG_FIXES',
  ]),
  templateBody: z.string().trim().min(5),
  requireApproval: z.boolean().default(true),
  projectId: z.string().trim().optional().nullable(),
});

export const updateReleaseTemplateSchema = createReleaseTemplateSchema.partial();

export const createReleaseFromPrSchema = z.object({
  repositoryId: z.string().trim().min(1, 'Repository is required'),
  branch: z.string().trim().min(1, 'Branch is required').max(120),
  prNumber: z.number().int().positive().optional().nullable(),
  prNumbers: z.array(z.number().int().positive()).max(30).optional(),
  commitShas: z.array(z.string().trim().min(4)).max(50).optional(),
  generateNotesNow: z.boolean().default(false),
  version: z.string().trim().max(60).optional().nullable(),
  name: z.string().trim().max(140).optional().nullable(),
  environment: projectReleaseEnvironmentEnum.optional().nullable(),
});

export const collectPrsIntoReleaseSchema = z.object({
  branch: z.string().trim().min(1).max(120).optional(),
  prNumbers: z.array(z.number().int().positive()).max(30).default([]),
  commitShas: z.array(z.string().trim().min(4)).max(50).default([]),
});

export const repoAutomationSchema = z.object({
  autoReleaseOnPush: z.boolean(),
  autoReleaseBranches: z.array(z.string().trim().min(1)).default([]),
  autoPublishToGitHub: z.boolean().optional(),
  autoReleaseNotify: z.boolean().optional(),
  autoReleaseDestinationIds: z.array(z.string().trim().min(1)).optional(),
});

export type CreateReleaseDto = z.infer<typeof createReleaseSchema>;
export type UpdateReleaseDto = z.infer<typeof updateReleaseSchema>;
export type CollectChangesDto = z.infer<typeof collectChangesSchema>;
export type AddManualChangeDto = z.infer<typeof addManualChangeSchema>;
export type UpdateChangeDto = z.infer<typeof updateChangeSchema>;
export type GenerateNotesDto = z.infer<typeof generateNotesSchema>;
export type UpdateNoteDto = z.infer<typeof updateNoteSchema>;
export type ApprovalDecisionDto = z.infer<typeof approvalDecisionSchema>;
export type PublishReleaseDto = z.infer<typeof publishReleaseSchema>;
export type CreateReleaseTemplateDto = z.infer<typeof createReleaseTemplateSchema>;
export type UpdateReleaseTemplateDto = z.infer<typeof updateReleaseTemplateSchema>;
export type CreateReleaseFromPrDto = z.infer<typeof createReleaseFromPrSchema>;
export type CollectPrsIntoReleaseDto = z.infer<typeof collectPrsIntoReleaseSchema>;
export type RepoAutomationDto = z.infer<typeof repoAutomationSchema>;
