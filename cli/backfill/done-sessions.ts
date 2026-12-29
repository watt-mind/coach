import { Prisma } from '@prisma/client'
import { createValueRepairCommand, type ValueRepair } from './value-repair'

type Session = {
  id: string
  userId: string
  completed: boolean | null
  completionStatus: string
}

const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)

const hasVisibleActivity = Prisma.sql`EXISTS (
  SELECT 1 FROM "Workout" w
  WHERE w."plannedWorkoutId" = p."id" AND w."userId" = p."userId" AND NOT w."isDuplicate"
)`

/** What linking an activity stores, see completeLinkedPlan. Without `updatedAt`: it is no edit. */
export const doneSessionsRepair: ValueRepair<Session> = {
  name: 'done-sessions',
  what: 'Sessions',
  find: (prisma, userId) => prisma.$queryRaw<Session[]>`
    SELECT p."id", p."userId", p."completed", p."completionStatus"
    FROM "PlannedWorkout" p
    WHERE p."completionStatus" <> 'SKIPPED'
      AND (p."completed" IS NOT TRUE OR p."completionStatus" <> 'COMPLETED')
      AND p."category" IS DISTINCT FROM 'Note' AND p."type" IS DISTINCT FROM 'Note'
      AND ${hasVisibleActivity}
      ${userId ? Prisma.sql`AND p."userId" = ${userId}` : Prisma.empty}
    ORDER BY p."userId", p."id"`,
  async repair(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "PlannedWorkout" p SET "completed" = true, "completionStatus" = 'COMPLETED'
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS old("id" text, "completed" boolean, "completionStatus" text)
        WHERE p."id" = old."id" AND p."completed" IS NOT DISTINCT FROM old."completed"
          AND p."completionStatus" = old."completionStatus" AND ${hasVisibleActivity}
        RETURNING p."id"`
    )
  },
  async restore(tx, rows) {
    return idsOf(
      await tx.$queryRaw<{ id: string }[]>`
        UPDATE "PlannedWorkout" p
        SET "completed" = old."completed", "completionStatus" = old."completionStatus"
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
          AS old("id" text, "completed" boolean, "completionStatus" text)
        WHERE p."id" = old."id" AND p."completed" AND p."completionStatus" = 'COMPLETED'
        RETURNING p."id"`
    )
  }
}

export default createValueRepairCommand(doneSessionsRepair)
  .description('Mark planned sessions as done that have an activity but are stored as open')
  .addHelpText(
    'after',
    `
Older imports from Intervals.icu reset a session that an activity had completed. Compliance and the
coaching pages then counted it as missed, while the calendar showed it as done.

Skipped sessions stay skipped, and sessions whose only activity is a hidden copy stay as they are.
An interrupted run can be repeated. Restoring leaves sessions alone that changed since.
`
  )
