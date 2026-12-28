import { z } from 'zod';

export const createRoleSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(500).optional(),
  permissionKeys: z.array(z.string().trim().min(1)).default([]),
});

export type CreateRoleDto = z.infer<typeof createRoleSchema>;