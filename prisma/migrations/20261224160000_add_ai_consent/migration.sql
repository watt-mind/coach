-- AlterTable
ALTER TABLE "User" ADD COLUMN "aiConsentGranted" BOOLEAN,
ADD COLUMN "aiConsentVersion" TEXT,
ADD COLUMN "aiConsentUpdatedAt" TIMESTAMP(3);
