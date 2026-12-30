import { z } from 'zod';

export const attachedFileSchema = z.object({
  name: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(160).optional().default('text/plain'),
  content: z.string().min(1).max(40000),
});

export const linkAiContextSchema = z.object({
  projectId: z.string().min(1),
  repositoryId: z.string().optional().nullable(),
  repositoryIds: z.array(z.string().min(1)).max(8).optional(),
  azureConnectionId: z.string().optional().nullable(),
});

export const generateTicketsSchema = z
  .object({
    requirement: z.string().trim().max(8000).optional().default(''),
    projectId: z.string().trim().min(1, 'Select a Project first.'),
    repositoryId: z.string().optional().nullable(),
    repositoryIds: z.array(z.string().min(1)).max(6).optional(),
    azureConnectionId: z.string().optional().nullable(),
    includeCodeContext: z.boolean().optional().default(true),
    includeDocsContext: z.boolean().optional().default(true),
    includeAzureContext: z.boolean().optional().default(true),
    includeEpic: z.boolean().optional().default(true),
    includeFeature: z.boolean().optional().default(true),
    includeUserStory: z.boolean().optional().default(true),
    ticketGranularity: z
      .enum(['balanced', 'detailed', 'high_level'])
      .optional()
      .default('balanced'),
    attachedFiles: z.array(attachedFileSchema).max(8).optional().default([]),
  })
  .superRefine((data, ctx) => {
    if (data.requirement.trim().length < 5 && data.attachedFiles.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['requirement'],
        message: 'Describe the feature or attach at least one file (min 5 chars).',
      });
    }
  });

export const generateMomSchema = z
  .object({
    transcript: z.string().trim().max(40000).optional().default(''),
    projectId: z.string().optional().nullable(),
    meetingTitle: z.string().trim().max(160).optional().nullable(),
    meetingDate: z.string().trim().max(40).optional().nullable(),
    attachedFiles: z.array(attachedFileSchema).max(8).optional().default([]),
  })
  .superRefine((data, ctx) => {
    const combinedLen =
      data.transcript.trim().length +
      data.attachedFiles.reduce((sum, f) => sum + f.content.trim().length, 0);
    if (combinedLen < 20) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['transcript'],
        message: 'Paste a meeting transcript or attach a transcript file (min 20 chars).',
      });
    }
  });

export const pushAiTicketItemSchema = z.object({
  ref: z.string().trim().min(1).max(40),
  parentRef: z.string().trim().max(40).optional().default(''),
  workItemType: z.string().trim().min(1).max(60),
  layer: z.enum(['FE', 'BE', 'QA', 'General']).optional().default('General'),
  title: z.string().trim().min(1).max(255),
  description: z.string().max(16000).optional().default(''),
  acceptanceCriteria: z.string().max(16000).optional().default(''),
  priority: z.coerce.number().int().min(1).max(4).optional().default(2),
  effort: z.coerce.number().min(0).max(500).nullable().optional().default(null),
  tags: z.string().max(400).optional().default(''),
  relevantFiles: z.array(z.string()).max(30).optional().default([]),
});

export const pushAiTicketsSchema = z.object({
  azureConnectionId: z.string().min(1, 'Select an Azure DevOps Board first.'),
  tickets: z.array(pushAiTicketItemSchema).min(1).max(50),
});

export const analyzeProjectBriefSchema = z
  .object({
    brief: z.string().trim().max(40000).optional().default(''),
    projectId: z.string().optional().nullable(),
    clientContext: z.string().trim().max(200).optional().nullable(),
    constraints: z.string().trim().max(1000).optional().nullable(),
    attachedFiles: z.array(attachedFileSchema).max(8).optional().default([]),
  })
  .superRefine((data, ctx) => {
    const combinedLen =
      data.brief.trim().length +
      data.attachedFiles.reduce((sum, f) => sum + f.content.trim().length, 0);
    if (combinedLen < 15) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['brief'],
        message:
          'Paste project details / client message or attach a spec file (min 15 chars).',
      });
    }
  });

export type AttachedFileDto = z.infer<typeof attachedFileSchema>;
export type LinkAiContextDto = z.infer<typeof linkAiContextSchema>;
export type GenerateTicketsDto = z.infer<typeof generateTicketsSchema>;
export type GenerateMomDto = z.infer<typeof generateMomSchema>;
export type PushAiTicketItemDto = z.infer<typeof pushAiTicketItemSchema>;
export type PushAiTicketsDto = z.infer<typeof pushAiTicketsSchema>;
export type AnalyzeProjectBriefDto = z.infer<typeof analyzeProjectBriefSchema>;
