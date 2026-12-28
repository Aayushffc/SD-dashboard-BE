export interface RequestUser {
  id: string;
  name: string;
  email: string;
  permissions: string[];
  designation: string | null;
  isActive: boolean;
}