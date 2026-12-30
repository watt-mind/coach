import { Prisma } from '@prisma/client'
import { createValueRepairCommand, type ValueRepair } from './value-repair'

type Work = { id: string; userId: string; kilojoules: number }

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

/**
 * The old import stored round(kcal * 4.184) next to round(kcal), so they differ by up to 3 kJ.
 * Mechanical work is about a quarter of the energy burned and never comes close, except in
 * activities of a few kcal, which `calories` > 5 leaves out.
 */
const isEnergyBurned = (alias: string) => {
  const w = Prisma.raw(`"${alias}"`)
  return Prisma.sql`(${w}."source" = 'garmin' AND ${w}."calories" > 5
    AND abs(${w}."kilojoules" - ${w}."calories" * 4.184) <= 3)`
}

export const garminWorkRepair: ValueRepair<Work> = {
  name: 'garmin-work',
  what: 'Workouts',
  // Also workouts that took the value over from a hidden copy of Garmin
  find: (prisma, userId) => prisma.$queryRaw<Work[]>`
    SELECT w."id", w."userId", w."kilojoules"
    FROM "Workout" w
    WHERE w."kilojoules" > 0 AND NOT ('kilojoules' = ANY(w."manuallyEditedFields"))
      ${userId ? Prisma.sql`AND w."userId" = ${userId}` : Prisma.empty}
      AND (${isEnergyBurned('w')} OR EXISTS (
        SELECT 1 FROM "Workout" copy
        WHERE copy."duplicateOf" = w."id" AND copy."isDuplicate"
          AND copy."kilojoules" = w."kilojoules" AND ${isEnergyBurned('copy')}
      ))
    ORDER BY w."userId", w."id"`,
  async repair(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "kilojoules" = NULL
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS old("id" text, "kilojoules" int)
        WHERE w."id" = old."id" AND w."kilojoules" = old."kilojoules"
          AND NOT ('kilojoules' = ANY(w."manuallyEditedFields"))
        RETURNING w."id"`
    )
  },
  async restore(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "Workout" w SET "kilojoules" = old."kilojoules"
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS old("id" text, "kilojoules" int)
        WHERE w."id" = old."id" AND w."kilojoules" IS NULL
          AND NOT ('kilojoules' = ANY(w."manuallyEditedFields"))
        RETURNING w."id"`
    )
  }
}

export default createValueRepairCommand(garminWorkRepair)
  .description('Clear the work of Garmin workouts that is really the energy burned')
  .addHelpText(
    'after',
    `
Older imports from Garmin stored the energy burned, in kJ, as mechanical work, which is about four
times too much. The calories stay, and no other value is calculated from the work.

Work that an athlete entered or that a recording has stays. Use it with a release that contains
PR 910, or the next sync brings the values back. An interrupted run can be repeated. Restoring
leaves workouts alone that got another value since.
`
  )
