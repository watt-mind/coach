-- AlterTable
ALTER TABLE "Workout" ADD COLUMN "separatedFromIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
