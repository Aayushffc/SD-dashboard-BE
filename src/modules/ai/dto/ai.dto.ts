import { z } from 'zod';

export const linkAiContextSchema = z.object({
  projectId: z.string().min(1),
  repositoryId: z.string().optional().nullable(),
  repositoryIds: z.array(z.string().min(1)).max(8).optional(),
  azureConnectionId: z.string().optional().nullable(),
});

export const generateTicketsSchema = z.object({
  requirement: z
    .string()
    .trim()
    .min(5, 'Describe the feature or requirement (min 5 chars)')
    .max(5000),
  projectId: z.string().optional().nullable(),
  repositoryId: z.string().optional().nullable(),
  repositoryIds: z.array(z.string().min(1)).max(6).optional(),
  azureConnectionId: z.string().optional().nullable(),
  includeCodeContext: z.boolean().optional().default(true),
  includeDocsContext: z.boolean().optional().default(true),
  includeAzureContext: z.boolean().optional().default(true),
  ticketGranularity: z
    .enum(['balanced', 'detailed', 'high_level'])
    .optional()
    .default('balanced'),
});

export const generateMomSchema = z.object({
  transcript: z
    .string()
    .trim()
    .min(20, 'Paste the meeting transcript (min 20 chars)')
    .max(25000),
  projectId: z.string().optional().nullable(),
  meetingTitle: z.string().trim().max(160).optional().nullable(),
  meetingDate: z.string().trim().max(40).optional().nullable(),
});

export type LinkAiContextDto = z.infer<typeof linkAiContextSchema>;
export type GenerateTicketsDto = z.infer<typeof generateTicketsSchema>;
export type GenerateMomDto = z.infer<typeof generateMomSchema>;
