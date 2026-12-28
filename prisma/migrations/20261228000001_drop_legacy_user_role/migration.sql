-- Drop legacy UserRole enum and User.role column (RBAC now lives in Role/UserRoleAssignment)

-- DropColumn
ALTER TABLE "User" DROP COLUMN "role";

-- DropEnum
DROP TYPE "UserRole";
