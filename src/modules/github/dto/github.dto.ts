import { z } from 'zod';

export const connectRepoSchema = z.object({
  repoInput: z.string().trim().min(3).max(250),
  projectId: z
    .string()
    .trim()
    .min(1, 'Select a Project to connect this repository to.'),
  accountId: z.string().trim().optional().nullable(),
  token: z.string().trim().optional().nullable(),
  importReadmeToDocs: z.boolean().optional().default(false),
});

export const syncRepoSchema = z.object({
  token: z.string().trim().optional().nullable(),
});

export const savePatSchema = z.object({
  token: z.string().trim().min(10, 'Token is too short').max(300),
});

export const importDocsSchema = z.object({
  paths: z.array(z.string().trim().min(1)).max(1000).optional(),
  token: z.string().trim().optional().nullable(),
});

export const dispatchWorkflowSchema = z.object({
  ref: z.string().trim().min(1, 'Branch or tag ref is required').max(200),
  inputs: z.record(z.string(), z.string()).optional(),
});

export const indexRepoSchema = z.object({
  mode: z.enum(['full', 'incremental']).optional().default('full'),
  background: z.boolean().optional().default(false),
  deep: z.boolean().optional(),
});

export const updateRepoSettingsSchema = z.object({
  docSyncMode: z.enum(['READ_ONLY', 'LOCAL_ONLY', 'PR_BASED', 'RESTRICTED']),
});

export const registerWebhookSchema = z.object({
  webhookBaseUrl: z.string().trim().url().optional().nullable(),
});

export const askCodebaseSchema = z.object({
  question: z.string().trim().min(2, 'Enter a question about this repository').max(2000),
});

export const proposeDocPrSchema = z.object({
  filePath: z
    .string()
    .trim()
    .min(1, 'Markdown file path is required')
    .max(300)
    .refine((p) => /\.(md|mdx|markdown)$/i.test(p), {
      message: 'Only Markdown documentation files (.md, .mdx) can be modified. Source code modification is disabled.',
    }),
  content: z.string().min(1, 'Document content cannot be empty'),
  title: z.string().trim().min(2).max(200).optional(),
  summary: z.string().trim().max(500).optional(),
  documentId: z.string().trim().optional().nullable(),
});

export type ConnectRepoDto = z.infer<typeof connectRepoSchema>;
export type SyncRepoDto = z.infer<typeof syncRepoSchema>;
export type SavePatDto = z.infer<typeof savePatSchema>;
export type ImportDocsDto = z.infer<typeof importDocsSchema>;
export type DispatchWorkflowDto = z.infer<typeof dispatchWorkflowSchema>;
export type IndexRepoDto = z.infer<typeof indexRepoSchema>;
export type UpdateRepoSettingsDto = z.infer<typeof updateRepoSettingsSchema>;
export type RegisterWebhookDto = z.infer<typeof registerWebhookSchema>;
export type AskCodebaseDto = z.infer<typeof askCodebaseSchema>;
export type ProposeDocPrDto = z.infer<typeof proposeDocPrSchema>;
