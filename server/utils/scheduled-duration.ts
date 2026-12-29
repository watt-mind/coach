import { hasKnownStepDurations } from '../../shared/planned-step-scaling'
import { withIndoorFtp } from '../../shared/indoor-ftp'
import { resolveSportLoadTargeting } from './sport-load-targeting'
import { computeStructuredWorkoutDurationSec } from './structured-workout-persistence'

/**
 * The duration of a saved session to keep when it is scheduled. None when it is the one its steps
 * came to with the author's paces and the athlete's give their length: distances then take another
 * time. A duration entered by hand stays.
 */
export function scheduledDurationSec(options: {
  /** The steps as saved. */
  saved: unknown
  /** The same with the athlete's paces. */
  scheduled: unknown
  durationSec: number | null | undefined
  sportSettings: any
  workoutType?: string | null
}) {
  const { saved, scheduled, durationSec, workoutType } = options
  if (!durationSec || !Array.isArray((scheduled as any)?.steps)) return durationSec
  if (Math.abs(computeStructuredWorkoutDurationSec(saved, workoutType) - durationSec) > 1) {
    return durationSec
  }
  const targeting = resolveSportLoadTargeting(withIndoorFtp(options.sportSettings, workoutType))
  return hasKnownStepDurations(scheduled as { steps: any[] }, { ...targeting, workoutType })
    ? null
    : durationSec
}
