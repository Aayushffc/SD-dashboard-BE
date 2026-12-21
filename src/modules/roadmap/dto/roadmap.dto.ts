import { z } from 'zod';

export const releaseStatusEnum = z.enum([
  'PLANNED',
  'IN_PROGRESS',
  'COMPLETED',
  'ON_HOLD',
]);

export const milestoneStatusEnum = z.enum([
  'NOT_STARTED',
  'IN_PROGRESS',
  'COMPLETED',
  'DELAYED',
]);

export const releaseSchema = z.object({
  code: z.string().trim().min(1).max(20),
  name: z.string().trim().min(3).max(140),
  description: z.string().trim().min(5),
  status: releaseStatusEnum,
  targetDate: z.string().optional().nullable(),
  moduleIds: z.array(z.string()).optional().default([]),
});

export const milestoneSchema = z.object({
  releaseId: z.string().min(1),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().optional().nullable(),
  status: milestoneStatusEnum,
  targetDate: z.string().optional().nullable(),
});

export const milestoneStatusPatchSchema = z.object({
  status: milestoneStatusEnum,
});

export type ReleaseDto = z.infer<typeof releaseSchema>;
export type MilestoneDto = z.infer<typeof milestoneSchema>;
export type MilestoneStatusPatchDto = z.infer<typeof milestoneStatusPatchSchema>;
