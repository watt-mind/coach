/**
 * Workout Selection Policy
 * Decides which workouts to include in metabolic simulation for a given day.
 */
import { sportFamily } from '../../../shared/sport-family'

/** A planned session the athlete says they did. */
export function isMarkedDone(planned: any): boolean {
  return (
    planned.completionStatus !== 'SKIPPED' &&
    (planned.completed === true || planned.completionStatus === 'COMPLETED')
  )
}

function isSameSession(recorded: any, planned: any): boolean {
  const recordedType = String(recorded.type || '').toLowerCase()
  const plannedType = String(planned.type || '').toLowerCase()
  const family = sportFamily(recordedType)
  const sameSport =
    recordedType === plannedType || (family !== null && family === sportFamily(plannedType))
  return sameSport && (recorded.durationSec || 0) >= (planned.durationSec || 0) / 2
}

/**
 * The planned sessions of a day that no recorded activity stands for. One marked done without a
 * link still counts, unless an activity nobody linked looks like it: an import does not link to a
 * plan that is done already.
 */
export function unrecordedSessions(completed: any[], planned: any[]): any[] {
  const linkedIds = new Set(completed.map((w: any) => w.plannedWorkoutId).filter(Boolean))
  const unlinked = completed.filter((w: any) => !w.plannedWorkoutId)

  return planned.filter((p: any) => {
    if (p.completionStatus === 'SKIPPED') return false
    if (linkedIds.has(p.id) || p.completedWorkouts?.length) return false
    if (!isMarkedDone(p)) return true

    const match = unlinked.findIndex((w: any) => isSameSession(w, p))
    if (match < 0) return true
    unlinked.splice(match, 1)
    return false
  })
}

export function selectRelevantWorkouts(completed: any[], planned: any[]): any[] {
  return [...completed, ...unrecordedSessions(completed, planned)]
}

/** A day that is over: what was recorded, and what the athlete marked done without a recording. */
export function selectClosedDayWorkouts(completed: any[], planned: any[]): any[] {
  return [...completed, ...unrecordedSessions(completed, planned).filter(isMarkedDone)]
}
