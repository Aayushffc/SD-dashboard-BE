import { z } from 'zod';

export const userRoleSchema = z.enum([
  'ADMIN',
  'PROJECT_MANAGER',
  'TEAM_MEMBER',
  'VIEWER',
]);

export const createUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email(),
  password: z.string().min(6).max(128).optional(),
  role: userRoleSchema.default('TEAM_MEMBER'),
  designation: z.string().trim().max(120).optional().nullable(),
  responsibilities: z.string().trim().max(500).optional().nullable(),
});

export type CreateUserDto = z.infer<typeof createUserSchema>;
