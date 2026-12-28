import { z } from 'zod';

export const settingsSchema = z.object({
  workspaceName: z.string().trim().min(2).max(120),
  currentPhase: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional().nullable(),
  defaultTimezone: z.string().trim().min(2).max(60).optional(),
});

export type SettingsDto = z.infer<typeof settingsSchema>;

export const emailProviderSchema = z.object({
  activeEmailProvider: z.enum(['NONE', 'SMTP', 'RESEND']).optional(),
  smtpEnabled: z.boolean().optional(),
  resendEnabled: z.boolean().optional(),
});

export type EmailProviderDto = z.infer<typeof emailProviderSchema>;
