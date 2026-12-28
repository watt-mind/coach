import { isMaxHeartRateUnit } from '#shared/heart-rate-units'
import { withReadUnit } from '#shared/planned-step-reading'

export type TargetMetric = 'power' | 'heartRate' | 'pace'

export interface WorkoutTarget {
  value?: number
  range?: { start: number; end: number }
  ramp?: boolean
  units?: string
  zone?: number
  originalUnits?: string
  originalValue?: number
  originalRange?: { start: number; end: number }
  /** Watts or bpm of an athlete without a threshold to compare them with. */
  absolute?: boolean
  /** A zone the athlete has no limits for: good enough for a bar, not for a number. */
  approximate?: boolean
}

export interface TargetReferences {
  ftp: number
  lthr: number
  maxHr: number
  thresholdPace: number
}

type Zones = { min: number; max: number }[] | null | undefined

const DEFAULT_ZONES: Record<TargetMetric, [number, number][]> = {
  power: [
    [0.45, 0.55],
    [0.56, 0.75],
    [0.76, 0.9],
    [0.91, 1.05],
    [1.06, 1.2],
    [1.21, 1.5],
    [1.5, 1.8]
  ],
  heartRate: [
    [0.7, 0.8],
    [0.81, 0.89],
    [0.9, 0.93],
    [0.94, 0.99],
    [1, 1.02],
    [1.03, 1.06],
    [1.07, 1.1]
  ],
  pace: [
    [0.65, 0.77],
    [0.78, 0.87],
    [0.88, 0.94],
    [0.95, 1.01],
    [1.02, 1.11],
    [1.12, 1.25],
    [1.25, 1.4]
  ]
}

function topOf(target: WorkoutTarget) {
  return target.range ? target.range.end : target.value || 0
}

/** The hardest a target gets: a ramp or a range may be written from high to low. */
export function targetPeak(target: WorkoutTarget | null | undefined): number {
  if (!target) return 0
  return target.range ? Math.max(target.range.start, target.range.end) : target.value || 0
}

export function targetMidpoint(target: WorkoutTarget | null | undefined): number {
  if (!target) return 0
  return target.range ? (target.range.start + target.range.end) / 2 : target.value || 0
}

export function isZoneTarget(target: WorkoutTarget | null | undefined): boolean {
  return typeof target?.zone === 'number' || /zone/i.test(target?.units || '')
}

function zoneToShare(
  target: WorkoutTarget,
  metric: TargetMetric,
  reference: number,
  zones: Zones
): WorkoutTarget {
  const limits = (value: number) => {
    const index = Math.max(1, Math.round(value)) - 1
    const own = zones?.[index]
    if (reference > 0 && own && Number(own.max) > 0) {
      return { start: Number(own.min) / reference, end: Number(own.max) / reference, own: true }
    }
    const [start, end] = DEFAULT_ZONES[metric][Math.min(index, 6)]!
    return { start, end, own: false }
  }
  const first = target.range ? target.range.start : target.value || 0
  const last = topOf(target)
  const low = limits(first)
  const high = limits(last)
  return {
    value: (low.start + high.end) / 2,
    zone: Math.round(first) === Math.round(last) ? Math.max(1, Math.round(last)) : undefined,
    units: 'ratio',
    ramp: false,
    approximate: !low.own || !high.own
  }
}

/**
 * A target as a share of the athlete's threshold (1 = FTP, threshold heart rate or pace), so that
 * one chart can draw watts, bpm, zones and percentages. Keeps the written value for display.
 */
export function toThresholdShare(
  stored: WorkoutTarget,
  metric: TargetMetric,
  references: TargetReferences,
  zones?: Zones
): WorkoutTarget {
  const target = metric === 'pace' ? stored : withReadUnit(stored, metric)
  const reference = {
    power: references.ftp,
    heartRate: references.lthr,
    pace: references.thresholdPace
  }[metric]
  const units = (target.units || '').toLowerCase()
  if (units.includes('zone')) return zoneToShare(target, metric, reference, zones)

  const scale = (factor: number) =>
    target.range
      ? { range: { start: target.range.start * factor, end: target.range.end * factor } }
      : { value: (target.value || 0) * factor }
  const original = (originalUnits: string, factor = 1) => ({
    originalUnits,
    ...(target.range
      ? { originalRange: scale(factor).range }
      : { originalValue: scale(factor).value })
  })

  const written = { w: 'W', watts: 'W', bpm: 'bpm' }[units]
  if (written) {
    if (!(reference > 0)) return { ...target, ...original(written), absolute: true }
    return { ...scale(1 / reference), ramp: target.ramp, units: 'ratio', ...original(written) }
  }
  if (units === 'm/s') {
    if (!(reference > 0)) return { ...target, absolute: true }
    return { ...scale(1 / reference), ramp: target.ramp, units: '% Pace' }
  }

  const percent = topOf(target) > 3 ? 0.01 : 1
  if (metric === 'heartRate' && isMaxHeartRateUnit(units)) {
    const known = references.maxHr > 0 && references.lthr > 0
    return {
      ...scale(known ? (percent * references.maxHr) / references.lthr : percent),
      ramp: target.ramp,
      units: 'ratio',
      // Without both heart rates this is still a share of the maximum, so no bpm follows from it.
      approximate: !known,
      ...original('% max HR', percent * 100)
    }
  }
  return percent === 1 ? target : { ...target, ...scale(percent) }
}
