import { prescribedStepLength } from '#shared/planned-step-distance'

/** A step that lasts until the athlete ends it: it prescribes no time and no distance. */
export function isOpenStep(step: any, workoutType?: string | null): boolean {
  if (Number(step?.durationSeconds || step?.duration) > 0) return false
  return prescribedStepLength(step, workoutType).type === 'open'
}
