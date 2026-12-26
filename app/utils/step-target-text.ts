import { isMaxHeartRateUnit } from '#shared/heart-rate-units'
import { paceToMps } from '#shared/pace-units'
import { formatPace } from '~/utils/metrics'

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** The two ends of a target, the same number twice for a single value, or null without numbers. */
function endsOf(target: any): [number, number] | null {
  const ends = finite(target?.range?.start)
    ? [target.range.start, target.range.end ?? target.range.start]
    : [target?.value ?? target?.zone, target?.value ?? target?.zone]
  // A range can start at 0, such as an easy spin at 0-50%.
  return ends.every((end) => finite(end) && end >= 0) && Math.max(...ends) > 0
    ? (ends as [number, number])
    : null
}

function join(ends: [number, number], format: (value: number) => string | number) {
  const [from, to] = ends.map((end) => String(format(end)))
  return from === to ? from! : `${from}-${to}`
}

/** Shares are stored as 0.75 or as 75. */
const joinPercent = (ends: [number, number]) => {
  const scale = Math.max(...ends) > 3 ? 1 : 100
  return `${join(ends, (value) => Math.round(value * scale))}%`
}

/** The target of a step in the unit it was written in, or "-" when the step has none. */
export function formatStepTarget(step: any): string {
  const targets = [step?.power, step?.heartRate, step?.pace]
  const target = targets.find((item) => !item?.unresolved && endsOf(item))
  if (!target) return '-'

  const ends = endsOf(target)!
  const units = String(target.units || '')
    .trim()
    .toLowerCase()
  const hasOwnZone = target.kind === 'zone' && finite(target.zone)
  if (units.includes('zone') || hasOwnZone) {
    const zones: [number, number] = hasOwnZone ? [target.zone, target.zone] : ends
    return `Z${join(zones, Math.round)}`
  }

  if (target === step.power) {
    if (units === 'w' || units === 'watts') return `${join(ends, Math.round)} W`
    return `${joinPercent(ends)} FTP`
  }
  if (target === step.heartRate) {
    // Without a unit, a number that is too large for a share is in bpm.
    if (units === 'bpm' || (!units && Math.max(...ends) > 3)) {
      return `${join(ends, Math.round)} bpm`
    }
    return `${joinPercent(ends)} ${isMaxHeartRateUnit(units) ? 'max HR' : 'LTHR'}`
  }

  const speeds = ends.map((end) => paceToMps(end, target.units))
  if (speeds.every((speed) => speed !== null)) {
    return join(speeds as [number, number], (speed) => formatPace(1000 / speed, 'Kilometers'))
  }
  return `${joinPercent(ends)} pace`
}
