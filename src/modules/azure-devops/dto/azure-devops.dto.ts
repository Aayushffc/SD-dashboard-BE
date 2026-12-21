import { z } from 'zod';

export const azureConnectSchema = z.object({
  projectId: z.string().optional().nullable(),
  autoCreateProject: z.boolean().optional().default(false),
  organization: z.string().trim().min(1).max(120),
  azureProject: z.string().trim().min(1).max(120),
  pat: z.string().trim().optional().nullable(),
});

export const azureDiscoverSchema = z.object({
  organization: z.string().trim().min(1).max(120),
  pat: z.string().trim().optional().nullable(),
});

export const azureImportAllSchema = z.object({
  organization: z.string().trim().min(1).max(120),
  pat: z.string().trim().optional().nullable(),
  projectNames: z.array(z.string().trim().min(1)).max(50).optional(),
});

export type AzureConnectDto = z.infer<typeof azureConnectSchema>;
export type AzureDiscoverDto = z.infer<typeof azureDiscoverSchema>;
export type AzureImportAllDto = z.infer<typeof azureImportAllSchema>;
