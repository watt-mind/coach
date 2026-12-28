/**
 * Shared chart/editor render helpers. Uses canonical envelope fields only; never
 * infers pace units from numeric magnitude.
 */
import { heartRateShareOfThreshold, isMaxHeartRateUnit } from './heart-rate-units'
import { withReadUnit } from './planned-step-reading'
import { powerZoneTargetWatts, zoneTargetBounds } from './step-zone-targets'
import { paceToMps, type ZoneProfileSnapshot } from './structured-workout-contract'

export type ChartMetric = 'power' | 'hr' | 'pace'

export type StepTargetRefs = {
  ftp: number
  lthr: number
  maxHr: number
  thresholdPace: number
}

export function isUnresolvedTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false
  return (target as any).unresolved === true || (target as any).kind === 'freeform'
}

function finiteMidpoint(value: unknown, range?: { start?: unknown; end?: unknown }): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (range && typeof range.start === 'number' && typeof range.end === 'number') {
    return (range.start + range.end) / 2
  }
  return null
}

/** Canonical m/s from a pace target, or null when unresolved. */
export function resolveCanonicalPaceMps(pace: any, snapshot?: ZoneProfileSnapshot): number | null {
  if (!pace || isUnresolvedTarget(pace)) return null
  if (pace.metric === 'pace' && pace.rangeMps) {
    const min = Number(pace.rangeMps.min)
    const max = Number(pace.rangeMps.max)
    if (Number.isFinite(min) && Number.isFinite(max)) return (min + max) / 2
  }
  const mid = finiteMidpoint(pace.value, pace.range)
  if (mid === null) return null
  return paceToMps(mid, pace.units || pace.sourceUnit)
}

export function resolvePaceZoneBounds(
  zoneIndex: number,
  snapshot?: ZoneProfileSnapshot
): { start: number; end: number } | null {
  const index = Math.max(1, Math.round(zoneIndex))
  const zone = snapshot?.pace?.ranges?.[index - 1]
  if (!zone || !Number.isFinite(zone.min) || !Number.isFinite(zone.max)) return null
  return { start: zone.min, end: zone.max }
}

/** The threshold that shares of a metric refer to, 0 when unknown. */
function thresholdFor(metric: ChartMetric, refs: StepTargetRefs, snapshot?: ZoneProfileSnapshot) {
  if (metric === 'power') return Number(refs.ftp || 0)
  if (metric === 'hr') return Number(refs.lthr || 0)
  return Number(snapshot?.pace?.thresholdMps || refs.thresholdPace || 0)
}

type StepTarget =
  /** In watts, bpm or m/s. */
  | { value: number }
  /** Of the threshold, or with `ofMaxHr` of the highest heart rate. */
  | { share: number; ofMaxHr?: boolean }

/** The middle of a target as it was written, null when it is unresolved. */
function readStepTarget(
  step: any,
  metric: ChartMetric,
  snapshot?: ZoneProfileSnapshot
): StepTarget | null {
  if (metric === 'pace') {
    const pace = step?.pace
    if (isUnresolvedTarget(pace)) return null
    if (pace?.kind === 'zone' && typeof pace.zone === 'number') {
      const bounds = resolvePaceZoneBounds(pace.zone, snapshot)
      return bounds && { value: (bounds.start + bounds.end) / 2 }
    }
    const mps = resolveCanonicalPaceMps(pace, snapshot)
    return mps === null ? null : { value: mps }
  }

  const target =
    metric === 'hr'
      ? withReadUnit(step?.heartRate, 'heartRate')
      : withReadUnit(step?.power, 'power')
  if (isUnresolvedTarget(target)) return null
  const units = String(target?.units || '').toLowerCase()
  if (units.includes('zone')) {
    const bounds =
      metric === 'hr'
        ? zoneTargetBounds(target, snapshot?.heartRate?.ranges)
        : powerZoneTargetWatts(target, snapshot?.power?.ranges)
    return bounds && { value: (bounds.low + bounds.high) / 2 }
  }
  const mid = finiteMidpoint(target?.value, target?.range)
  if (mid === null) return null
  const isAbsolute = metric === 'hr' ? units === 'bpm' : units === 'w' || units === 'watts'
  if (isAbsolute) return { value: mid }
  return {
    share: mid > 3 ? mid / 100 : mid,
    ofMaxHr: metric === 'hr' && isMaxHeartRateUnit(units)
  }
}

/** Relative intensity (0–1.5) for chart bars; 0 when target is unresolved. */
export function resolveStepChartIntensity(
  step: any,
  metric: ChartMetric,
  refs: StepTargetRefs,
  snapshot?: ZoneProfileSnapshot
): number {
  const target = readStepTarget(step, metric, snapshot)
  if (!target) return 0
  if ('share' in target) {
    return target.ofMaxHr ? heartRateShareOfThreshold(target.share, 'maxhr', refs) : target.share
  }
  const threshold = thresholdFor(metric, refs, snapshot)
  return threshold > 0 ? target.value / threshold : 0
}

/** The middle of a target in watts, bpm or m/s. Only a relative one needs a threshold; else 0. */
export function resolveStepTargetValue(
  step: any,
  metric: ChartMetric,
  refs: StepTargetRefs,
  snapshot?: ZoneProfileSnapshot
): number {
  const target = readStepTarget(step, metric, snapshot)
  if (!target) return 0
  if ('value' in target) return target.value
  // Without the highest heart rate its share can only stand for one of the threshold
  if (target.ofMaxHr && refs.maxHr > 0) return target.share * refs.maxHr
  return target.share * thresholdFor(metric, refs, snapshot)
}

/** "Z2", or "Z2-3" for a target across zones. */
function zoneLabel(target: any): string {
  const [low, high] = [target.range?.start ?? target.value, target.range?.end ?? target.value]
    .map((zone) => Math.round(Number(zone)))
    .sort((a, b) => a - b)
  return low === high ? `Z${low}` : `Z${low}-${high}`
}

export function formatStepTargetLabel(
  step: any,
  metric: ChartMetric,
  snapshot?: ZoneProfileSnapshot
): string {
  if (metric === 'pace') {
    const pace = step?.pace
    if (isUnresolvedTarget(pace)) return 'Unresolved pace'
    if (pace?.kind === 'zone') return `Z${pace.zone}`
    const mps = resolveCanonicalPaceMps(pace, snapshot)
    if (mps === null) return 'Unresolved pace'
    const secPerKm = 1000 / mps
    const min = Math.floor(secPerKm / 60)
    const sec = Math.round(secPerKm % 60)
    return `${min}:${String(sec).padStart(2, '0')}/km`
  }
  if (metric === 'hr') {
    const hr = withReadUnit(step?.heartRate, 'heartRate')
    if (isUnresolvedTarget(hr)) return 'Unresolved HR'
    const units = String(hr?.units || '').toLowerCase()
    if (units.includes('zone')) return zoneLabel(hr)
    const mid = finiteMidpoint(hr?.value, hr?.range)
    if (mid === null) return 'Unresolved HR'
    if (units === 'bpm') return `${Math.round(mid)} bpm`
    const percent = Math.round(mid > 3 ? mid : mid * 100)
    return `${percent}% ${isMaxHeartRateUnit(units) ? 'max HR' : 'LTHR'}`
  }
  const power = withReadUnit(step?.power, 'power')
  if (isUnresolvedTarget(power)) return 'Unresolved power'
  const units = String(power?.units || '').toLowerCase()
  if (units.includes('zone')) return zoneLabel(power)
  const mid = finiteMidpoint(power?.value, power?.range)
  if (mid === null) return 'Unresolved power'
  if (units === 'w' || units === 'watts') return `${Math.round(mid)} W`
  return `${Math.round(mid > 3 ? mid : mid * 100)}% FTP`
}
