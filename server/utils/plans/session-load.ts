import { getEffectiveTss, getStressScore, type WorkoutLoad } from '../../../shared/training-load'
import { TSS_PER_HOUR } from './week-targets'

/** What a session that stays on the calendar takes of its week: its recordings, else its plan. */
export function sessionLoad(session: {
  durationSec: number | null
  tss: number | null
  completedWorkouts?: Array<WorkoutLoad & { durationSec?: number | null }>
}) {
  const done = session.completedWorkouts ?? []
  const seconds =
    done.reduce((sum, workout) => sum + (workout.durationSec || 0), 0) || session.durationSec || 0
  // What has no known load still takes its part of the week's budget, by its duration.
  const unmeasuredSeconds = done.some((workout) => getEffectiveTss(workout) !== null)
    ? done
        .filter((workout) => getEffectiveTss(workout) === null)
        .reduce((sum, workout) => sum + (workout.durationSec || 0), 0)
    : seconds
  const measuredLoad = done.reduce((sum, workout) => sum + getStressScore(workout), 0)
  return {
    seconds,
    budgetTss: done.length
      ? measuredLoad + (unmeasuredSeconds / 3600) * TSS_PER_HOUR
      : (session.tss ?? (seconds / 3600) * TSS_PER_HOUR)
  }
}
