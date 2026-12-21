import { z } from 'zod';

export const connectRepoSchema = z.object({
  repoInput: z.string().trim().min(3).max(250),
  projectId: z.string().optional().nullable(),
  token: z.string().trim().optional().nullable(),
  importReadmeToDocs: z.boolean().optional().default(true),
});

export const syncRepoSchema = z.object({
  token: z.string().trim().optional().nullable(),
});

export type ConnectRepoDto = z.infer<typeof connectRepoSchema>;
export type SyncRepoDto = z.infer<typeof syncRepoSchema>;
