import { z } from 'zod';

export const projectSchema = z.object({
  code: z.string().trim().min(2).max(20),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  status: z.enum(['ACTIVE', 'PLANNING', 'MAINTENANCE', 'ARCHIVED']),
  techStack: z.string().trim().max(240).optional().nullable(),
  ownerId: z.string().optional().nullable(),
});

export type ProjectDto = z.infer<typeof projectSchema>;
