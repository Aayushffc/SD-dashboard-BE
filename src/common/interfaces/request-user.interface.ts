export interface RequestUser {
  id: string;
  name: string;
  email: string;
  permissions: string[];
  roles: string[];
  designation: string | null;
  isActive: boolean;
}