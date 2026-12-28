import { z } from 'zod';

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  roleIds: z.array(z.string().trim().min(1)).optional(),
  designation: z.string().trim().max(120).optional().nullable(),
  responsibilities: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional(),
});

export type UpdateUserDto = z.infer<typeof updateUserSchema>;