import { z } from 'zod';

export const oauthSyncSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(160).optional(),
  provider: z.string().trim().min(1),
  providerAccountId: z.string().trim().min(1),
});

export type OAuthSyncDto = z.infer<typeof oauthSyncSchema>;
