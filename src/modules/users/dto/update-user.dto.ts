import { z } from 'zod';
import { userRoleSchema } from './create-user.dto.js';

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: userRoleSchema.optional(),
  designation: z.string().trim().max(120).optional().nullable(),
  responsibilities: z.string().trim().max(500).optional().nullable(),
  isActive: z.boolean().optional(),
});

export type UpdateUserDto = z.infer<typeof updateUserSchema>;
