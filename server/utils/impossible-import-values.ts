import { isPossibleClimb } from '../../shared/workout-limits'

type Measured = {
  type?: unknown
  durationSec?: unknown
  elevationGain?: unknown
  averageHr?: unknown
  maxHr?: unknown
}

/**
 * The values of an import without a climb that the time rules out, and without the heart rate of 0
 * that some providers send when there was no sensor. `stored` fills in what an update leaves out.
 */
export function withoutImpossibleValues<T extends object>(data: T, stored?: Measured | null): T {
  const values = data as Measured
  const cleared: Partial<Record<keyof Measured, null>> = {}
  if (values.averageHr === 0) cleared.averageHr = null
  if (values.maxHr === 0) cleared.maxHr = null
  if (
    typeof values.elevationGain === 'number' &&
    !isPossibleClimb(
      (values.type ?? stored?.type) as string | null | undefined,
      values.elevationGain,
      (values.durationSec ?? stored?.durationSec) as number | null | undefined
    )
  ) {
    cleared.elevationGain = null
  }
  return { ...data, ...cleared }
}
