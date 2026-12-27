import { Prisma } from '@prisma/client'

/** Mirrors getTssLoad and hasEditedTss, with null for missing TSS so averages skip it. */
export const workoutTssSql = Prisma.sql`COALESCE(CASE WHEN "tss" <> 0
  OR 'tss' = ANY("manuallyEditedFields")
  OR ("source" = 'manual' AND "tss" IS DISTINCT FROM "tssEstimate")
  THEN "tss" END,
  CASE WHEN "trainingLoad" > 0 THEN "trainingLoad" END,
  CASE WHEN "hrLoad" > 0 THEN "hrLoad" END)`
