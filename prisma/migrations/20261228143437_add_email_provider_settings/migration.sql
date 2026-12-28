-- CreateEnum
CREATE TYPE "EmailProvider" AS ENUM ('NONE', 'SMTP', 'RESEND');

-- AlterTable
ALTER TABLE "WorkspaceSetting" ADD COLUMN     "activeEmailProvider" "EmailProvider" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "resendEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "smtpEnabled" BOOLEAN NOT NULL DEFAULT false;
