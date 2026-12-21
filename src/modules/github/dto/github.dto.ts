import { z } from 'zod';

export const connectRepoSchema = z.object({
  repoInput: z.string().trim().min(3).max(250),
  projectId: z.string().optional().nullable(),
  autoCreateProject: z.boolean().optional().default(false),
  token: z.string().trim().optional().nullable(),
  importReadmeToDocs: z.boolean().optional().default(true),
});

export const syncRepoSchema = z.object({
  token: z.string().trim().optional().nullable(),
});

export const savePatSchema = z.object({
  token: z.string().trim().min(10, 'Token is too short').max(300),
});

export const importDocsSchema = z.object({
  paths: z.array(z.string().trim().min(1)).max(25).optional(),
  token: z.string().trim().optional().nullable(),
});

export const dispatchWorkflowSchema = z.object({
  ref: z.string().trim().min(1, 'Branch or tag ref is required').max(200),
  inputs: z.record(z.string(), z.string()).optional(),
});

export type ConnectRepoDto = z.infer<typeof connectRepoSchema>;
export type SyncRepoDto = z.infer<typeof syncRepoSchema>;
export type SavePatDto = z.infer<typeof savePatSchema>;
export type ImportDocsDto = z.infer<typeof importDocsSchema>;
export type DispatchWorkflowDto = z.infer<typeof dispatchWorkflowSchema>;
