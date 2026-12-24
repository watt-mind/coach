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
