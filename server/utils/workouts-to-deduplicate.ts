import { Prisma, type PrismaClient } from '@prisma/client'
import { workoutRepository } from './repositories/workoutRepository'
import { attachStreamsToWorkouts } from './repositories/workoutStreamRepository'
import { DEDUPLICATE_WORKOUT_SELECT } from './services/deduplicationService'

const COMPARE_AGAIN_DAYS = 30

/**
 * From when on a sync compares visible workouts once more (CW-1389). What it merges can't be undone
 * as a whole, so older history is left to a repair with a dry run.
 */
export const compareAgainSince = () =>
  new Date(Date.now() - COMPARE_AGAIN_DAYS * 24 * 60 * 60 * 1000)

/**
 * All workouts of an athlete, hidden ones too, with what `findDuplicateGroups` reads. The narrow
 * select avoids loading multi-MB `rawJson` and `aiAnalysis` blobs across the whole history.
 */
export async function loadWorkoutsToDeduplicate(
  prisma: Pick<PrismaClient, '$queryRaw'>,
  userId: string
) {
  const workouts = await workoutRepository.getForUser(userId, {
    includeDuplicates: true,
    orderBy: { date: 'desc' },
    select: DEDUPLICATE_WORKOUT_SELECT
  })

  // Of `rawJson`, only what Garmin says about multisport activities is read, so Postgres extracts
  // these values.
  const garminWorkouts = workouts.filter((w) => w.source === 'garmin')
  if (garminWorkouts.length > 0) {
    const parentRows = await prisma.$queryRaw<
      Array<{ id: string; parentSummaryId: string | null; isParent: boolean }>
    >(Prisma.sql`
      SELECT "id", "rawJson"->>'parentSummaryId' AS "parentSummaryId",
        COALESCE("rawJson"->>'isParent' = 'true', false) AS "isParent"
      FROM "Workout"
      WHERE "userId" = ${userId}
        AND "source" = 'garmin'
        AND ("rawJson"->>'parentSummaryId' IS NOT NULL OR "rawJson"->>'isParent' = 'true')
    `)
    const parentById = new Map(
      parentRows.map(({ id, parentSummaryId, isParent }) => [id, { parentSummaryId, isParent }])
    )
    for (const workout of garminWorkouts) {
      const rawJson = parentById.get(workout.id)
      if (rawJson) (workout as any).rawJson = rawJson
    }
  }

  // Only whether a workout has streams is read, so no stream columns are loaded: this can cover
  // hundreds of workouts (CW-224).
  return attachStreamsToWorkouts(workouts, { fields: [] })
}
