import {
  listExecutablePlannedSteps,
  plannedStepDurationSeconds
} from '../../../shared/planned-step-traversal'
export function plannedPowerZone(watts: number, zones: { max: number }[] | undefined) {
  if (!zones?.length || !Number.isFinite(watts)) return -1
  // FTP fractions can fall between adjacent whole-watt zone limits.
  const target = Math.round(watts)
  const index = zones.findIndex((zone) => target <= zone.max)
  return index < 0 ? zones.length - 1 : index
}

export function plannedZoneSeconds(
  workouts: { status?: string; structuredWorkout?: { steps?: unknown } }[],
  ftp: number | undefined,
  zoneIndex: (watts: number) => number
) {
  const result = new Array<number>(8).fill(0)
  if (!ftp) return result
  for (const workout of workouts) {
    if (workout.status === 'skipped') continue
    for (const { step } of listExecutablePlannedSteps(workout.structuredWorkout?.steps)) {
      const duration = plannedStepDurationSeconds(step)
      const power = step.power
      if (!power || duration <= 0) continue
      const target = power.value || (power.range ? (power.range.start + power.range.end) / 2 : 0)
      if (!(target > 0)) continue
      const zone = zoneIndex(target * ftp)
      if (zone >= 0 && zone < result.length) result[zone] = result[zone]! + duration
    }
  }
  return result
}
