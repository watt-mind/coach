import { powerZoneTargetWatts } from '../../../shared/step-zone-targets'
import { isUnresolvedTarget } from '../../../shared/workout-render-model'
import {
  listExecutablePlannedSteps,
  plannedStepDurationSeconds
} from '../../../shared/planned-step-traversal'
import { readPlannedSteps } from '../../../shared/planned-step-reading'
export function plannedPowerZone(watts: number, zones: { max: number }[] | undefined) {
  if (!zones?.length || !Number.isFinite(watts)) return -1
  // FTP fractions can fall between adjacent whole-watt zone limits.
  const target = Math.round(watts)
  const index = zones.findIndex((zone) => target <= zone.max)
  return index < 0 ? zones.length - 1 : index
}

type PowerZones = { min: number; max: number }[]

function plannedWatts(power: any, ftp?: number, zones?: PowerZones) {
  if (!power || isUnresolvedTarget(power)) return null
  const units = String(power.units ?? power.unit ?? '')
    .replace(/\s+/g, '')
    .toLowerCase()
  if (units.includes('zone') || /^z\d/.test(units)) {
    const bounds = powerZoneTargetWatts(power, zones)
    return bounds ? (bounds.low + bounds.high) / 2 : null
  }
  const { start, end } = power.range ?? {}
  const target =
    start != null && end != null ? (Number(start) + Number(end)) / 2 : Number(power.value)
  if (!Number.isFinite(target) || target <= 0) return null
  if (units === 'w' || units === 'watt' || units === 'watts') return target
  if (
    !ftp ||
    !['', '%', 'pct', 'percent', 'relative', 'ftp', '%ftp', '%offtp', 'percentftp'].includes(units)
  )
    return null
  return (target > 3 ? target / 100 : target) * ftp
}

export function plannedZoneSeconds<
  W extends { status?: string; structuredWorkout?: { steps?: unknown } | null }
>(
  workouts: W[],
  /**
   * The FTP and watt zones each workout is planned with: an indoor ride has its own. An empty list
   * of zones says that its sport has none, so the zones of the rows do not stand in.
   */
  thresholds: number | undefined | ((workout: W) => { ftp?: number; powerZones?: PowerZones }),
  zoneIndex: (watts: number) => number,
  zones?: PowerZones
) {
  const result = new Array<number>(8).fill(0)
  for (const workout of workouts) {
    if (workout.status === 'skipped') continue
    const { ftp, powerZones } =
      typeof thresholds === 'function'
        ? thresholds(workout)
        : { ftp: thresholds, powerZones: undefined }
    const targetZones = powerZones ?? zones
    const steps = readPlannedSteps(workout.structuredWorkout?.steps)
    for (const { step } of listExecutablePlannedSteps(steps)) {
      const duration = plannedStepDurationSeconds(step)
      if (duration <= 0) continue
      const watts = plannedWatts(step.power, ftp, targetZones)
      if (watts === null) continue
      const zone = zoneIndex(watts)
      if (zone >= 0 && zone < result.length) result[zone] = result[zone]! + duration
    }
  }
  return result
}
