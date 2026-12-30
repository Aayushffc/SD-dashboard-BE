import { z } from 'zod';

export const azureAuthSourceSchema = z.enum(['auto', 'oauth', 'env-pat']);

export const azureConnectSchema = z.object({
  projectId: z
    .string()
    .trim()
    .min(1, 'Select a Project to connect this Azure DevOps board to.'),
  organization: z.string().trim().min(1).max(120),
  azureProject: z.string().trim().min(1).max(120),
  pat: z.string().trim().optional().nullable(),
  authSource: azureAuthSourceSchema.optional(),
  background: z.boolean().optional(),
});

export const azureDiscoverSchema = z.object({
  organization: z.string().trim().min(1).max(120),
  pat: z.string().trim().optional().nullable(),
  authSource: azureAuthSourceSchema.optional(),
});

export type AzureAuthSource = z.infer<typeof azureAuthSourceSchema>;
export type AzureConnectDto = z.infer<typeof azureConnectSchema>;
export type AzureDiscoverDto = z.infer<typeof azureDiscoverSchema>;
