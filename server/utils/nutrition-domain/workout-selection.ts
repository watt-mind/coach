/**
 * Workout Selection Policy
 * Decides which workouts to include in metabolic simulation for a given day.
 */
import { sportFamily } from '../../../shared/sport-family'
import { normalizeWorkoutSport } from '../../../shared/workout-support-matrix'

/** A planned session the athlete says they did. */
export function isMarkedDone(planned: any): boolean {
  return (
    planned.completionStatus !== 'SKIPPED' &&
    (planned.completed === true || planned.completionStatus === 'COMPLETED')
  )
}

/** The sport by any of its names: a planned `Gym` is recorded as `WeightTraining`. */
function sportKey(type: unknown): string {
  const name = String(type || '').toLowerCase()
  if (normalizeWorkoutSport(name) === 'strength') return 'strength'
  return sportFamily(name) ?? name
}

function isSameSession(recorded: any, planned: any): boolean {
  return (
    sportKey(recorded.type) === sportKey(planned.type) &&
    (recorded.durationSec || 0) >= (planned.durationSec || 0) / 2
  )
}

const longestFirst = (a: any, b: any) => (b.durationSec || 0) - (a.durationSec || 0)

/**
 * The planned sessions of a day that no recorded activity stands for. One marked done without a
 * link still counts, unless an activity nobody linked looks like it: an import does not link to a
 * plan that is done already.
 */
export function unrecordedSessions(completed: any[], planned: any[]): any[] {
  const linkedIds = new Set(completed.map((w: any) => w.plannedWorkoutId).filter(Boolean))
  const open = planned.filter(
    (p: any) =>
      p.completionStatus !== 'SKIPPED' && !linkedIds.has(p.id) && !p.completedWorkouts?.length
  )

  // By length, so that a short session does not take the activity that only a long one can be
  const unlinked = completed.filter((w: any) => !w.plannedWorkoutId).sort(longestFirst)
  const recorded = new Set<any>()
  for (const session of open.filter(isMarkedDone).sort(longestFirst)) {
    const match = unlinked.findIndex((w: any) => isSameSession(w, session))
    if (match < 0) continue
    unlinked.splice(match, 1)
    recorded.add(session)
  }
  return open.filter((p: any) => !recorded.has(p))
}

export function selectRelevantWorkouts(completed: any[], planned: any[]): any[] {
  return [...completed, ...unrecordedSessions(completed, planned)]
}

/** A day that is over: what was recorded, and what the athlete marked done without a recording. */
export function selectClosedDayWorkouts(completed: any[], planned: any[]): any[] {
  return [...completed, ...unrecordedSessions(completed, planned).filter(isMarkedDone)]
}
