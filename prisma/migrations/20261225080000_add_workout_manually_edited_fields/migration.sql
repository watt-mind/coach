-- AlterTable
ALTER TABLE "Workout" ADD COLUMN "manuallyEditedFields" TEXT[] DEFAULT ARRAY[]::TEXT[];
