import type { Prisma } from '@prisma/client'
import { isIntervalsEventId } from './intervals'

/** The fields of an Intervals.icu publish target that `getPublishedEventId` needs. */
export const PUBLISHED_EVENT_TARGETS = {
  where: { provider: 'intervals' },
  select: { externalId: true, createdByCoachWatts: true }
} as const

/**
 * The event that Coach Watts published for a workout, or null for an imported or local workout.
 * A target without `createdByCoachWatts` proves nothing about a workout of the athlete, because
 * imported events got one too when they were edited. Its event can also be older than the
 * workout's own.
 */
export function getPublishedEventId(workout: {
  externalId: string
  managedBy: string
  publishTargets?: Array<{ externalId: string | null; createdByCoachWatts?: boolean }>
}): string | null {
  const target = workout.publishTargets?.[0]
  const targetEventId = isIntervalsEventId(target?.externalId) ? target!.externalId : null
  if (targetEventId && target!.createdByCoachWatts) return targetEventId
  if (workout.managedBy === 'USER') return null
  return workout.managedBy === 'COACH_WATTS' && isIntervalsEventId(workout.externalId)
    ? workout.externalId
    : targetEventId
}

/**
 * The Intervals.icu account that an event is in, where the event tells it. A removal that waits for
 * a connection keeps it, because the athlete can connect another account next.
 */
export function eventAccount(rawJson: unknown): { athleteId?: string } {
  const athleteId = (rawJson as { athlete_id?: unknown } | null | undefined)?.athlete_id
  return athleteId ? { athleteId: String(athleteId) } : {}
}

/** A skipped workout gets no event. Its publication waits until the workout is planned again. */
export function isHeldBySkip(workout: { completionStatus: string; externalId: string }) {
  return workout.completionStatus === 'SKIPPED' && !isIntervalsEventId(workout.externalId)
}

/**
 * The event to store on a workout of which only the target names it. Everything that sends changes
 * looks at the workout itself. Null when there is none, or when an import already stored the event
 * as another workout.
 */
export async function findEventToAdopt(
  client: Prisma.TransactionClient,
  workout: Parameters<typeof getPublishedEventId>[0] & { userId: string }
): Promise<string | null> {
  if (isIntervalsEventId(workout.externalId)) return null
  const externalId = getPublishedEventId(workout)
  if (!externalId) return null
  const { userId } = workout
  return (await client.plannedWorkout.count({ where: { userId, externalId } })) ? null : externalId
}
