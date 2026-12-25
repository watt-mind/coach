import { intervalsPublishTarget } from './intervals-sync'
import { getPublishedEventId } from './published-event'

/**
 * The fields to save with an athlete's content edit of a workout. A generated one becomes theirs,
 * so that recalculating the week or clearing the plan keeps it.
 */
export function athleteTakeoverFields(
  workout: Parameters<typeof getPublishedEventId>[0] & { id: string }
) {
  if (workout.managedBy === 'USER') return {}
  // Without the tag only the target tells that the event is not an imported one.
  const eventId = getPublishedEventId(workout)
  return {
    managedBy: 'USER',
    ...(eventId ? { publishTargets: intervalsPublishTarget(workout.id, eventId) } : {})
  }
}
