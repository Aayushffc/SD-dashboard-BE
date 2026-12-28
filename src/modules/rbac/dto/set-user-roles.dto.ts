import { z } from 'zod';

export const setUserRolesSchema = z.object({
  roleIds: z.array(z.string().trim().min(1)),
});

export type SetUserRolesDto = z.infer<typeof setUserRolesSchema>;