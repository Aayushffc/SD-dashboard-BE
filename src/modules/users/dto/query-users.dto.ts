import { z } from 'zod';

export const queryUsersSchema = z.object({
  search: z.string().trim().optional(),
  roleId: z.string().trim().optional(),
  activeOnly: z.stringbool().optional(),
});

export type QueryUsersDto = z.infer<typeof queryUsersSchema>;