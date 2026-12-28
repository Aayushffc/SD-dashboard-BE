import { z } from 'zod';

export const setRolePermissionsSchema = z.object({
  permissionKeys: z.array(z.string().trim().min(1)),
});

export type SetRolePermissionsDto = z.infer<typeof setRolePermissionsSchema>;