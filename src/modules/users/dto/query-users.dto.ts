import { z } from 'zod';
import { userRoleSchema } from './create-user.dto.js';

export const queryUsersSchema = z.object({
  search: z.string().trim().optional(),
  role: userRoleSchema.optional(),
  activeOnly: z.stringbool().optional(),
});

export type QueryUsersDto = z.infer<typeof queryUsersSchema>;
