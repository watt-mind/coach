import { splitPaceMeters } from '#shared/swim-pace'
import { paceToMps } from '#shared/pace-units'
import { isMaxHeartRateUnit } from '#shared/heart-rate-units'
import { usesImperialDistance } from '~/utils/metrics'
import { getStepMetric, getTargetForMetric, type StepMetric } from '~/utils/step-target-units'

export type StepPaceContext = {
  workoutType?: string | null
  /** The distance unit from the athlete's profile. */
  distanceUnits?: string | null
}

/** What a pace is given for: 100 m swimming, 500 m rowing, otherwise a kilometer or a mile. */
export function stepPaceUnit({ workoutType, distanceUnits }: StepPaceContext) {
  const meters = splitPaceMeters(workoutType)
  if (meters) return { meters, label: `/${meters} m` }
  return usesImperialDistance(distanceUnits)
    ? { meters: 1609.344, label: '/mi' }
    : { meters: 1000, label: '/km' }
}

/** The time for the distance of the pace unit, as "4:30"; null without a speed. */
export function stepPaceTime(speedMps: number, context: StepPaceContext): string | null {
  if (!(speedMps > 0)) return null
  const seconds = Math.round(stepPaceUnit(context).meters / speedMps)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const span = (first: string | number, last: string | number) =>
  first === last ? String(first) : `${first}-${last}`

/**
 * The pace target of a step as it was entered: "4:30/km", "1:32/100 m" or "90% Pace". Null for a
 * zone, which has no numbers of its own, and for a target that could not be read.
 */
export function enteredPaceText(
  pace: any,
  context: StepPaceContext & { paceLabel: string }
): string | null {
  if (!pace || typeof pace !== 'object' || pace.unresolved || pace.kind === 'freeform') return null
  const units = String(pace.units || '')
    .trim()
    .toLowerCase()
  if (pace.kind === 'zone' || units.includes('zone')) return null

  const written = pace.range ?? { start: pace.value, end: pace.value }
  const isPercent = ['%', '%pace', 'percentpace', 'pace', 'relative'].includes(units)
  const share =
    pace.kind === 'relative' && pace.relativeToThreshold
      ? { start: pace.relativeToThreshold.min, end: pace.relativeToThreshold.max }
      : isPercent
        ? written
        : null
  if (share) {
    const percents = [share.start, share.end].map((value) =>
      Math.round(Number(value) > 3 ? Number(value) : Number(value) * 100)
    )
    return percents.every((value) => value > 0)
      ? `${span(percents[0]!, percents[1]!)}% ${context.paceLabel}`
      : null
  }

  const speeds = pace.rangeMps
    ? [Number(pace.rangeMps.min), Number(pace.rangeMps.max)]
    : [written.start, written.end].map((value) => paceToMps(value, units) ?? 0)
  // The faster end is the shorter time, which is written first.
  const [fast, slow] = [Math.max(...speeds), Math.min(...speeds)].map((speed) =>
    stepPaceTime(speed, context)
  )
  return fast && slow ? `${span(fast, slow)}${stepPaceUnit(context).label}` : null
}

/** The target of a step in the words it was entered with, or null for a step without one. */
export function enteredTargetText(
  step: any,
  context: StepPaceContext & { paceLabel: string }
): string | null {
  const metrics = { power: 'power', hr: 'heartRate', pace: 'pace' } as const
  const primary = Object.entries(metrics).find(([, field]) => field === step?.primaryTarget)?.[0]
  const metric = getStepMetric(step, (primary as StepMetric) ?? 'pace')
  const target = getTargetForMetric(step, metric)
  if (!target || typeof target !== 'object' || target.unresolved) return null

  const units = String(target.units || '').toLowerCase()
  const { start, end } = target.range ?? { start: target.value, end: target.value }
  if (metric === 'pace' && !units.includes('zone')) return enteredPaceText(target, context)
  if (!(Number(end) > 0)) return null
  if (units.includes('zone')) {
    const zone = span(`Z${Math.round(start)}`, `Z${Math.round(end)}`)
    return metric === 'pace' ? `${zone} ${context.paceLabel}` : zone
  }

  if (units === 'w' || units === 'watts') return `${span(Math.round(start), Math.round(end))} W`
  if (units === 'bpm') return `${span(Math.round(start), Math.round(end))} bpm`
  const percent = (value: number) => Math.round(end > 3 ? value : value * 100)
  const reference = metric === 'power' ? 'FTP' : isMaxHeartRateUnit(units) ? 'max HR' : 'LTHR'
  return `${span(percent(start), percent(end))}% ${reference}`
}
