import type { UserRole } from '@prisma/client';

export interface RequestUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  designation: string | null;
  isActive: boolean;
}
