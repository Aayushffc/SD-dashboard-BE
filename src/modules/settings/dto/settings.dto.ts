import { z } from 'zod';

export const settingsSchema = z.object({
  workspaceName: z.string().trim().min(2).max(120),
  currentPhase: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional().nullable(),
});

export type SettingsDto = z.infer<typeof settingsSchema>;
