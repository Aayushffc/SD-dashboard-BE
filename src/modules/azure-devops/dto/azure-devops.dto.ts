import { z } from 'zod';

export const azureConnectSchema = z.object({
  projectId: z.string().min(1),
  organization: z.string().trim().min(1).max(120),
  azureProject: z.string().trim().min(1).max(120),
  pat: z.string().trim().optional().nullable(),
});

export type AzureConnectDto = z.infer<typeof azureConnectSchema>;
