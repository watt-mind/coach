import {
  formatSteadyTargetStyleInstruction,
  normalizeTargetPolicy,
  toLegacyLoadPreference,
  type MetricTarget,
  type TargetPolicy
} from '../../server/utils/workout-target-policy'
import {
  normalizeTargetFormatPolicy,
  type TargetFormatPolicy
} from '../../server/utils/workout-target-format-policy'
import {
  heartRateShareOfThreshold,
  isMaxHeartRateUnit,
  withPlausibleHeartRateUnit
} from '../../shared/heart-rate-units'
import { isSpeedUnit, paceToMps } from '../../shared/pace-units'
import { matchesSplit, splitPaceTarget } from '../../shared/planned-step-distance'
import { isRampRange } from '../../shared/planned-step-reading'
import { normalizeWorkoutSport } from '../../shared/workout-support-matrix'

type TargetStepMetric = 'power' | 'heartRate' | 'pace' | 'rpe'
export type StepIntent =
  | 'warmup'
  | 'recovery'
  | 'easy'
  | 'endurance'
  | 'tempo'
  | 'threshold'
  | 'vo2'
  | 'anaerobic'
  | 'sprint'
  | 'cooldown'
  | 'drills'
  | 'strides'

export const STEP_INTENTS: StepIntent[] = [
  'warmup',
  'recovery',
  'easy',
  'endurance',
  'tempo',
  'threshold',
  'vo2',
  'anaerobic',
  'sprint',
  'cooldown',
  'drills',
  'strides'
]

export interface WorkoutTargetingOverride {
  targetPolicy?: Partial<TargetPolicy> | null
  targetFormatPolicy?: {
    heartRate?: Partial<TargetFormatPolicy['heartRate']>
    power?: Partial<TargetFormatPolicy['power']>
    pace?: Partial<TargetFormatPolicy['pace']>
    cadence?: Partial<TargetFormatPolicy['cadence']>
  } | null
  loadPreference?: string | null
}

function toMetricToken(metric: MetricTarget): string {
  if (metric === 'heartRate') return 'HR'
  if (metric === 'power') return 'POWER'
  if (metric === 'pace') return 'PACE'
  return 'RPE'
}

function metricLabel(metric: MetricTarget): string {
  if (metric === 'heartRate') return 'Heart Rate'
  if (metric === 'power') return 'Power'
  if (metric === 'pace') return 'Pace'
  return 'RPE'
}

function cloneZones(value: unknown) {
  return Array.isArray(value) ? JSON.parse(JSON.stringify(value)) : []
}

function hasMetricTarget(step: any, metric: TargetStepMetric): boolean {
  if (metric === 'rpe') return typeof step?.rpe === 'number'
  const target = step?.[metric]
  return Boolean(target && (typeof target.value === 'number' || target.range))
}

function defaultMetricValue(stepType: string | undefined): number {
  if (stepType === 'Warmup') return 0.6
  if (stepType === 'Rest') return 0.5
  if (stepType === 'Cooldown') return 0.55
  return 0.75
}

function ensureMetricTarget(step: any, metric: TargetStepMetric, value: number) {
  if (metric === 'heartRate') {
    step.heartRate = step.heartRate || {}
    if (typeof step.heartRate.value !== 'number' && !step.heartRate.range) {
      step.heartRate.value = value
    }
    if (!step.heartRate.units) step.heartRate.units = 'LTHR'
    return
  }

  if (metric === 'power') {
    step.power = step.power || {}
    if (typeof step.power.value !== 'number' && !step.power.range) {
      step.power.value = value
    }
    if (!step.power.units) step.power.units = '%'
    return
  }

  if (metric === 'pace') {
    step.pace = step.pace || {}
    if (typeof step.pace.value !== 'number' && !step.pace.range) {
      step.pace.value = value
    }
    if (!step.pace.units) step.pace.units = 'Pace'
    return
  }

  if (typeof step.rpe !== 'number') {
    step.rpe = Math.min(10, Math.max(1, Math.round(value * 10)))
  }
}

function removeOtherMetricTargets(step: any, selectedMetric: TargetStepMetric) {
  if (selectedMetric !== 'power') delete step.power
  if (selectedMetric !== 'heartRate') delete step.heartRate
  if (selectedMetric !== 'pace') delete step.pace
  if (selectedMetric !== 'rpe') delete step.rpe
}

export function normalizeCooldownRampDirection(step: any) {
  if (step?.type !== 'Cooldown') return

  for (const metric of ['power', 'heartRate', 'pace'] as const) {
    const target = step?.[metric]
    if (!target?.range || target.ramp !== true) continue
    const start = Number(target.range.start)
    const end = Number(target.range.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) continue
    target.range = { start: end, end: start }
  }
}

export function normalizeWarmupRampDirection(step: any) {
  if (step?.type !== 'Warmup') return

  for (const metric of ['power', 'heartRate', 'pace'] as const) {
    const target = step?.[metric]
    if (!target?.range || target.ramp !== true) continue
    const start = Number(target.range.start)
    const end = Number(target.range.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || start <= end) continue
    target.range = { start: end, end: start }
  }
}

function flattenWarmupCooldownPaceWhenPreferRange(
  step: any,
  targetFormatPolicy: TargetFormatPolicy
) {
  const stepType = String(step?.type || '')
  if (stepType !== 'Warmup' && stepType !== 'Cooldown') return
  if (step?.primaryTarget !== 'pace') return
  if (targetFormatPolicy.pace.mode !== 'percentPace' || !targetFormatPolicy.pace.preferRange) return

  const target = step?.pace
  if (!target?.range) return

  const start = Number(target.range.start)
  const end = Number(target.range.end)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return

  target.range = { start: Math.min(start, end), end: Math.max(start, end) }
  target.ramp = false
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n))
}

function normalizeIntent(value: unknown): StepIntent | null {
  const raw = String(value || '')
    .trim()
    .toLowerCase()
  return STEP_INTENTS.includes(raw as StepIntent) ? (raw as StepIntent) : null
}

function defaultIntentForStepType(stepType: string | undefined): StepIntent {
  if (stepType === 'Warmup') return 'warmup'
  if (stepType === 'Cooldown') return 'cooldown'
  if (stepType === 'Rest') return 'recovery'
  return 'endurance'
}

function intentBand(intent: StepIntent): { low: number; high: number } {
  switch (intent) {
    case 'warmup':
      return { low: 0.5, high: 0.7 }
    case 'cooldown':
      return { low: 0.45, high: 0.65 }
    case 'recovery':
      return { low: 0.45, high: 0.65 }
    case 'easy':
      return { low: 0.6, high: 0.75 }
    case 'endurance':
      return { low: 0.7, high: 0.82 }
    case 'tempo':
      return { low: 0.82, high: 0.92 }
    case 'threshold':
      return { low: 0.92, high: 1.02 }
    case 'vo2':
      return { low: 1.03, high: 1.12 }
    case 'anaerobic':
      return { low: 1.1, high: 1.3 }
    case 'sprint':
      return { low: 1.2, high: 1.5 }
    case 'drills':
      return { low: 0.6, high: 0.8 }
    case 'strides':
      return { low: 1.0, high: 1.2 }
    default:
      return { low: 0.65, high: 0.85 }
  }
}

function inferIntentFromFactor(
  factor: number,
  fallbackIntent: StepIntent,
  stepType?: string
): StepIntent {
  if (!Number.isFinite(factor)) return fallbackIntent
  const candidates = STEP_INTENTS.filter((intent) => {
    if (stepType === 'Warmup') return intent === 'warmup'
    if (stepType === 'Cooldown') return intent === 'cooldown'
    if (stepType === 'Rest') return intent === 'recovery'
    return !['warmup', 'cooldown'].includes(intent)
  })

  const containing = candidates.find((intent) => {
    const band = intentBand(intent)
    return factor >= band.low && factor <= band.high
  })
  if (containing) return containing

  let closest = fallbackIntent
  let smallestDistance = Number.POSITIVE_INFINITY
  for (const intent of candidates) {
    const band = intentBand(intent)
    const midpoint = (band.low + band.high) / 2
    const distance = Math.abs(midpoint - factor)
    if (distance < smallestDistance) {
      smallestDistance = distance
      closest = intent
    }
  }
  return closest
}

function targetFactor(
  target: any,
  metric: TargetStepMetric,
  refs: { ftp: number; lthr: number; maxHr?: number; thresholdPace: number }
): number | null {
  const base = toTargetObject(target)
  const value = targetMidpoint(base)
  if (value === null) return null
  const units = String(base?.units || '')
    .trim()
    .toLowerCase()

  if (metric === 'heartRate') {
    if (units.includes('zone')) return null
    if (units === 'bpm' || (!units && value > 3)) return refs.lthr > 0 ? value / refs.lthr : null
    const share = value > 2 ? value / 100 : value
    return heartRateShareOfThreshold(share, units, refs)
  }

  if (metric === 'power') {
    if (units.includes('zone')) return null
    if (units === 'w' || units === 'watts' || (!units && value > 3)) {
      return refs.ftp > 0 ? value / refs.ftp : null
    }
    if (value > 3) return value / 100
    return value
  }

  if (metric === 'pace') {
    if (units.includes('zone')) return clamp(0.45 + Math.max(1, Math.min(7, value)) * 0.1, 0.3, 1.5)
    const mps = paceValueToMps(value, units, refs.thresholdPace)
    if (mps !== null && refs.thresholdPace > 0) return mps / refs.thresholdPace
    if (value > 2) return value / 100
    return value
  }

  if (metric === 'rpe') return clamp(value / 10, 0.3, 1.5)
  return null
}

function mpsToPaceUnit(mps: number, units: string, originalValue: number): number | null {
  if (!Number.isFinite(mps) || mps <= 0) return null
  const normalized = units.trim().toLowerCase()
  if (normalized === 'm/s') return Number(mps.toFixed(3))
  const original = paceToMps(originalValue, normalized)
  if (original === null) return null
  if (isSpeedUnit(normalized)) return Number(((originalValue * mps) / original).toFixed(2))
  // A time per distance gets shorter as the speed goes up, in minutes or seconds as it was.
  const time = (originalValue * original) / mps
  return time > 45 ? Math.round(time) : Number(time.toFixed(2))
}

function clampTargetInOwnUnits(
  target: any,
  metric: 'heartRate' | 'power' | 'pace',
  nextFactor: number,
  step: any,
  refs: { ftp: number; lthr: number; maxHr?: number; thresholdPace: number }
): any | null {
  const units = String(target?.units || '').trim()
  const normalized = units.toLowerCase()
  if (normalized.includes('zone')) return null

  const rawMid = targetMidpoint(target)
  if (rawMid === null) return null

  const preserveRange = (
    clampedMid: number,
    halfWidth: number,
    roundFn: (v: number) => number,
    descending: boolean
  ) => {
    const low = Math.max(0, roundFn(clampedMid - halfWidth))
    const high = Math.max(0, roundFn(clampedMid + halfWidth))
    return {
      range: descending ? { start: high, end: low } : { start: low, end: high },
      ramp: isRampRange(step, target),
      units: units || undefined
    }
  }

  if (metric === 'heartRate') {
    const isBpm = normalized === 'bpm' || (!normalized && rawMid > 3)
    if (isBpm) {
      if (!(refs.lthr > 0)) return null
      const clampedMid = Math.floor(nextFactor * refs.lthr + 1e-9)
      if (target?.range) {
        const halfWidth = Math.max(0, Math.abs(target.range.end - target.range.start) / 2)
        return {
          ...preserveRange(
            clampedMid,
            halfWidth,
            Math.floor,
            target.range.start > target.range.end
          ),
          units: units || 'bpm'
        }
      }
      return { value: clampedMid, units: units || 'bpm' }
    }

    const isPercent100 = rawMid > 2
    const targetShare =
      isMaxHeartRateUnit(units) && refs.lthr > 0 && refs.maxHr && refs.maxHr > 0
        ? (nextFactor * refs.lthr) / refs.maxHr
        : nextFactor
    const clampedValue = isPercent100
      ? Math.round(targetShare * 100)
      : Number(targetShare.toFixed(4))
    if (target?.range) {
      const halfWidth = Math.max(0, Math.abs(target.range.end - target.range.start) / 2)
      const roundFn = isPercent100 ? Math.round : (v: number) => Number(v.toFixed(4))
      return {
        ...preserveRange(clampedValue, halfWidth, roundFn, target.range.start > target.range.end),
        units: units || 'LTHR'
      }
    }
    return { value: clampedValue, units: units || 'LTHR' }
  }

  if (metric === 'power') {
    const isWatts = normalized === 'w' || normalized === 'watts' || (!normalized && rawMid > 3)
    if (isWatts) {
      if (!(refs.ftp > 0)) return null
      const clampedMid = Math.round(nextFactor * refs.ftp)
      if (target?.range) {
        const halfWidth = Math.max(0, Math.abs(target.range.end - target.range.start) / 2)
        return {
          ...preserveRange(
            clampedMid,
            halfWidth,
            Math.round,
            target.range.start > target.range.end
          ),
          units: units || 'w'
        }
      }
      return { value: clampedMid, units: units || 'w' }
    }

    const isPercent100 = rawMid > 3
    const clampedValue = isPercent100 ? Math.round(nextFactor * 100) : Number(nextFactor.toFixed(4))
    if (target?.range) {
      const halfWidth = Math.max(0, Math.abs(target.range.end - target.range.start) / 2)
      const roundFn = isPercent100 ? Math.round : (v: number) => Number(v.toFixed(4))
      return {
        ...preserveRange(clampedValue, halfWidth, roundFn, target.range.start > target.range.end),
        units: units || '%'
      }
    }
    return { value: clampedValue, units: units || '%' }
  }

  // metric === 'pace'
  const isAbsolutePaceUnit = isSpeedUnit(normalized) || normalized.includes('/')
  if (isAbsolutePaceUnit) {
    if (!(refs.thresholdPace > 0)) return null
    const clampedMps = nextFactor * refs.thresholdPace
    if (target?.range) {
      const startMps = paceValueToMps(target.range.start, units, refs.thresholdPace)
      const endMps = paceValueToMps(target.range.end, units, refs.thresholdPace)
      if (startMps === null || endMps === null) return null
      const halfFactor = Math.abs(endMps - startMps) / (2 * refs.thresholdPace)
      const lowMps = Math.max(0.1, nextFactor - halfFactor) * refs.thresholdPace
      const highMps = (nextFactor + halfFactor) * refs.thresholdPace
      const startSpeed = startMps <= endMps ? lowMps : highMps
      const endSpeed = startMps <= endMps ? highMps : lowMps
      const nextStart = mpsToPaceUnit(startSpeed, units, target.range.start)
      const nextEnd = mpsToPaceUnit(endSpeed, units, target.range.end)
      if (nextStart === null || nextEnd === null) return null
      return {
        range: { start: nextStart, end: nextEnd },
        ramp: isRampRange(step, target),
        units
      }
    }
    const nextValue = mpsToPaceUnit(clampedMps, units, rawMid)
    if (nextValue === null) return null
    return { value: nextValue, units }
  }

  const isPercent100 = rawMid > 20 && rawMid <= 150
  const clampedValue = isPercent100 ? Math.round(nextFactor * 100) : Number(nextFactor.toFixed(4))
  if (target?.range) {
    const halfWidth = Math.max(0, Math.abs(target.range.end - target.range.start) / 2)
    const roundFn = isPercent100 ? Math.round : (v: number) => Number(v.toFixed(4))
    return {
      ...preserveRange(clampedValue, halfWidth, roundFn, target.range.start > target.range.end),
      units: units || 'Pace'
    }
  }
  return { value: clampedValue, units: units || 'Pace' }
}

export function applyStepIntentGuard(
  step: any,
  refs: { ftp: number; lthr: number; maxHr?: number; thresholdPace: number },
  options: { keepTarget?: boolean } = {}
) {
  const explicitIntent = normalizeIntent(step?.intent)
  const intent = explicitIntent || defaultIntentForStepType(step?.type)
  step.intent = intent

  const primary = (step?.primaryTarget || 'heartRate') as TargetStepMetric
  const preferredMetric: TargetStepMetric =
    primary === 'heartRate' || primary === 'power' || primary === 'pace' || primary === 'rpe'
      ? primary
      : 'heartRate'
  const metricOrder: TargetStepMetric[] = [preferredMetric, 'heartRate', 'power', 'pace', 'rpe']
  const dedupedMetricOrder = metricOrder.filter((m, i) => metricOrder.indexOf(m) === i)
  const selectedMetric = dedupedMetricOrder.find(
    (metric) => targetFactor(step[metric], metric, refs) !== null
  )
  if (!selectedMetric) return
  const factor = targetFactor(step[selectedMetric], selectedMetric, refs)
  if (factor === null) return

  const band = intentBand(intent)
  if (explicitIntent) {
    const inferredIntent = inferIntentFromFactor(factor, intent, step?.type)
    step.intent = inferredIntent
    if (!step.primaryTarget) step.primaryTarget = selectedMetric
    return
  }

  if (factor >= band.low && factor <= band.high) return

  const shouldClampInferredTarget =
    !options.keepTarget &&
    !(selectedMetric === 'pace' && matchesSplit(step)) &&
    !explicitIntent &&
    ['Warmup', 'Cooldown', 'Rest'].includes(String(step?.type || ''))

  if (shouldClampInferredTarget) {
    const nextFactor = clamp(factor, band.low, band.high)
    if (selectedMetric === 'heartRate' || selectedMetric === 'power' || selectedMetric === 'pace') {
      const clampedTarget = clampTargetInOwnUnits(
        step[selectedMetric],
        selectedMetric,
        nextFactor,
        step,
        refs
      )
      if (clampedTarget) step[selectedMetric] = clampedTarget
      return
    }

    if (selectedMetric === 'rpe') {
      step.rpe = Math.min(10, Math.max(1, Math.round(nextFactor * 10)))
      return
    }
  }

  step.intent = inferIntentFromFactor(factor, intent, step?.type)
  if (!step.primaryTarget) step.primaryTarget = selectedMetric
}

export function resolveWorkoutTargeting(
  sportSettings: any,
  override?: WorkoutTargetingOverride | null,
  workoutType?: string | null
) {
  const mergedTargetPolicy = {
    ...(sportSettings?.targetPolicy || {}),
    ...(override?.targetPolicy || {})
  }
  const mergedTargetFormatPolicy = {
    ...(sportSettings?.targetFormatPolicy || {}),
    ...(override?.targetFormatPolicy || {}),
    heartRate: {
      ...(sportSettings?.targetFormatPolicy?.heartRate || {}),
      ...(override?.targetFormatPolicy?.heartRate || {})
    },
    power: {
      ...(sportSettings?.targetFormatPolicy?.power || {}),
      ...(override?.targetFormatPolicy?.power || {})
    },
    pace: {
      ...(sportSettings?.targetFormatPolicy?.pace || {}),
      ...(override?.targetFormatPolicy?.pace || {})
    },
    cadence: {
      ...(sportSettings?.targetFormatPolicy?.cadence || {}),
      ...(override?.targetFormatPolicy?.cadence || {})
    }
  }
  const targetPolicy = normalizeTargetPolicy(
    mergedTargetPolicy,
    override?.loadPreference || sportSettings?.loadPreference
  )
  const targetFormatPolicy = normalizeTargetFormatPolicy(mergedTargetFormatPolicy)

  // Swim exports reject power, and pace needs a threshold pace, so neither is a swim target then.
  if (normalizeWorkoutSport(workoutType) === 'swim') {
    const hasThresholdPace = Number(sportSettings?.thresholdPace) > 0
    targetPolicy.fallbackOrder = targetPolicy.fallbackOrder.filter(
      (metric) => metric !== 'power' && (metric !== 'pace' || hasThresholdPace)
    )
    if (!targetPolicy.fallbackOrder.includes(targetPolicy.primaryMetric)) {
      targetPolicy.primaryMetric = targetPolicy.fallbackOrder[0]!
    }
  }

  // Keep explicit single-value targeting authoritative across save/regenerate flows.
  if (targetPolicy.defaultTargetStyle === 'value') {
    targetFormatPolicy.heartRate.preferRange = false
    targetFormatPolicy.power.preferRange = false
    targetFormatPolicy.pace.preferRange = false
  }

  const loadPreference = toLegacyLoadPreference(targetPolicy.fallbackOrder)
  const loadOrderTokens = targetPolicy.fallbackOrder.map(toMetricToken)
  const priorityText = loadOrderTokens.join(' > ')
  return { targetPolicy, targetFormatPolicy, loadPreference, loadOrderTokens, priorityText }
}

export function requiresPaceOrRpe(policy: { strictPrimary?: boolean; primaryMetric: string }) {
  return policy.strictPrimary && (policy.primaryMetric === 'pace' || policy.primaryMetric === 'rpe')
}

export function formatCompactTargetingBlock(
  targetPolicy: TargetPolicy,
  targetFormatPolicy: TargetFormatPolicy,
  priorityText: string
): string {
  const primaryMetric = metricLabel(targetPolicy.primaryMetric)
  const fallbackOrder = targetPolicy.fallbackOrder.map(metricLabel).join(' > ')
  const steadyRangeRule = formatSteadyTargetStyleInstruction(targetPolicy)
  const hrFormat = targetFormatPolicy.heartRate.preferRange ? 'prefer range' : 'single value'
  const powerFormat = targetFormatPolicy.power.preferRange ? 'prefer range' : 'single value'
  const paceFormat =
    targetFormatPolicy.pace.mode === 'absolutePace'
      ? 'absolute /km'
      : targetFormatPolicy.pace.preferRange
        ? 'prefer range'
        : 'single value'

  const includePower = !requiresPaceOrRpe(targetPolicy)

  return `- **TARGETING**: primary=${primaryMetric}, order=${priorityText}, fallback=${fallbackOrder}, strict=${targetPolicy.strictPrimary ? 'yes' : 'no'}, mixed=${targetPolicy.allowMixedTargetsPerStep ? 'allowed' : 'not allowed'}.
- **FORMAT**: HR=${targetFormatPolicy.heartRate.mode} (${hrFormat}), ${includePower ? `power=${targetFormatPolicy.power.mode} (${powerFormat}), ` : ''}pace=${paceFormat}.
- **UNITS**: HR=LTHR fractions (0.80), ${includePower ? 'power=% FTP (0.95), ' : ''}pace per format above. ${steadyRangeRule}
- Use one primary metric per step unless mixed targets are allowed.`
}

export function formatTargetPolicyPrompt(targetPolicy: TargetPolicy, loadPreference: string) {
  const fallbackOrder = targetPolicy.fallbackOrder.map(metricLabel).join(' > ')
  const primaryMetric = metricLabel(targetPolicy.primaryMetric)
  const steadyRangeRule = formatSteadyTargetStyleInstruction(targetPolicy)

  return `- **TARGET POLICY (source: sport settings)**:
  - Legacy order: ${loadPreference}
  - Primary metric: ${primaryMetric}
  - Fallback order: ${fallbackOrder}
  - Strict primary: ${targetPolicy.strictPrimary ? 'enabled' : 'disabled'}
  - Mixed targets in one step: ${targetPolicy.allowMixedTargetsPerStep ? 'allowed' : 'not allowed'}
  - ${steadyRangeRule}`
}

export function formatTargetFormatPolicyPrompt(targetFormatPolicy: TargetFormatPolicy) {
  return `- **TARGET FORMAT POLICY**:
  - Heart Rate: ${targetFormatPolicy.heartRate.mode} (${targetFormatPolicy.heartRate.preferRange ? 'prefer range' : 'single value allowed'})
  - Power: ${targetFormatPolicy.power.mode} (${targetFormatPolicy.power.preferRange ? 'prefer range' : 'single value allowed'})
  - Pace: ${targetFormatPolicy.pace.mode} (${targetFormatPolicy.pace.preferRange ? 'prefer range' : 'single value allowed'})
  - Cadence: ${targetFormatPolicy.cadence.mode}`
}

function toTargetObject(target: any): any {
  if (!target) return null
  if (Array.isArray(target)) {
    if (target.length >= 2)
      return { range: { start: Number(target[0]) || 0, end: Number(target[1]) || 0 } }
    if (target.length === 1) return { value: Number(target[0]) || 0 }
  }
  if (typeof target === 'number') return { value: target }
  if (typeof target === 'object') {
    if (target.range && typeof target.range === 'object') {
      return {
        range: {
          start: Number(target.range.start ?? target.range[0]) || 0,
          end: Number(target.range.end ?? target.range[1]) || 0
        },
        // A range that never said so stays recognisable as a widened single value
        ...(target.ramp === undefined ? {} : { ramp: target.ramp === true }),
        units: target.units
      }
    }
    if (target.start !== undefined && target.end !== undefined) {
      return {
        range: { start: Number(target.start) || 0, end: Number(target.end) || 0 },
        // A range that never said so stays recognisable as a widened single value
        ...(target.ramp === undefined ? {} : { ramp: target.ramp === true }),
        units: target.units
      }
    }
    if (target.value !== undefined) return { value: Number(target.value) || 0, units: target.units }
  }
  return null
}

function targetMidpoint(target: any): number | null {
  if (!target) return null
  if (typeof target.value === 'number') return target.value
  if (target.range) return (target.range.start + target.range.end) / 2
  return null
}

function applyPreferRange(target: any, preferRange: boolean, spread = 0.02) {
  if (!target) return target
  if (!preferRange || target.range || typeof target.value !== 'number') return target
  const start = Math.max(0, target.value - spread)
  const end = Math.max(start, target.value + spread)
  return { ...target, range: { start, end }, value: undefined }
}

function inferZoneIndexFromBounds(value: number, zones: any[]): number | null {
  if (!Array.isArray(zones) || zones.length === 0 || !Number.isFinite(value)) return null
  const idx = zones.findIndex(
    (z: any) => value >= Number(z.min || 0) && value <= Number(z.max || 0)
  )
  return idx >= 0 ? idx + 1 : null
}

function paceValueToMps(
  value: number,
  units: string | undefined,
  thresholdPace: number
): number | null {
  if (!Number.isFinite(value) || value <= 0) return null
  const normalizedUnits = String(units || '')
    .trim()
    .toLowerCase()
  if (normalizedUnits.includes('/') || isSpeedUnit(normalizedUnits))
    return paceToMps(value, normalizedUnits)

  if (normalizedUnits === '%pace' || normalizedUnits === 'percentpace') {
    if (value > 150) return 1000 / value
    if (value > 2 && value <= 20) return 1000 / (value * 60)
    if (thresholdPace > 0) {
      return (value > 3 ? value / 100 : value) * thresholdPace
    }
    return null
  }

  // Some model outputs carry absolute running speed while still labeling units as "Pace".
  if (isSpeedLabelledPace(value)) return value

  if (thresholdPace > 0) {
    if (value > 3) return (value / 100) * thresholdPace
    return value * thresholdPace
  }

  return null
}

/**
 * "Pace" is a share of the threshold pace. Only values that no share reaches, such as the 2.4 or 4
 * of some generated and stored runs, are speeds in m/s. Smaller ones are shares: a swim at 0.9 m/s
 * and one at 90% have the same number, so size says nothing there.
 */
function isSpeedLabelledPace(value: number) {
  return value > 1.5 && value < 8
}

/** No swimmer has a threshold this fast, and hardly a runner or walker a slower one. */
const SLOWEST_RUN_THRESHOLD_MPS = 1.8

/**
 * A generated warmup or cooldown of a run that goes from a speed to a share, such as 1.25 to 0.78:
 * nobody warms up beyond the threshold pace, so what is above it is a speed.
 */
function isSpeedInMixedRange(step: any, value: number, thresholdPace: number) {
  return (
    ['Warmup', 'Cooldown'].includes(step?.type) &&
    Boolean(step.pace?.range) &&
    thresholdPace >= SLOWEST_RUN_THRESHOLD_MPS &&
    value > 1.1 &&
    value <= 1.5
  )
}

function zoneBounds(target: any, zones: any[]) {
  const from = target?.range ? target.range.start : target?.value
  const to = target?.range ? target.range.end : target?.value
  if (typeof from !== 'number' || typeof to !== 'number') return null
  // A zone range runs from the start of its lowest zone to the end of its highest
  const low = zones?.[Math.round(Math.min(from, to)) - 1]
  const high = zones?.[Math.round(Math.max(from, to)) - 1]
  const start = Number(low?.min)
  const end = Number(high?.max)
  if (!low || !(end > 0)) return null
  const bounds = { start: Number.isFinite(start) ? start : 0, end }
  // A ramp keeps its direction
  return target.ramp === true && from > to ? { start: bounds.end, end: bounds.start } : bounds
}

function normalizeHeartRateTarget(
  step: any,
  targetFormatPolicy: TargetFormatPolicy,
  refs: { lthr: number; maxHr: number; hrZones: any[] }
) {
  const original = withPlausibleHeartRateUnit(toTargetObject(step.heartRate), step.type)
  if (!original) return
  const target = { ...original }
  const mode = targetFormatPolicy.heartRate.mode

  // A zone number is not a heart rate: convert through the zone bounds or keep it
  if (
    String(original.units || '')
      .toLowerCase()
      .includes('zone')
  ) {
    const bounds = zoneBounds(original, refs.hrZones)
    if (mode === 'zone' || !bounds) return
    target.range = bounds
    target.value = undefined
    target.units = 'bpm'
    step.heartRate = target
  }

  // null when the threshold needed for the conversion is unknown: never assume one
  const convert = (value: number, to: 'bpm' | 'lthr' | 'maxHr'): number | null => {
    const units = String(target.units || '')
      .trim()
      .toLowerCase()
    const from = isMaxHeartRateUnit(units)
      ? 'maxHr'
      : units === 'lthr' || units.includes('%')
        ? 'lthr'
        : units === 'bpm' || value > 3
          ? 'bpm'
          : 'lthr'
    const source = from !== 'bpm' && value > 2 ? value / 100 : value
    if (from === to) return source
    const bpm = from === 'bpm' ? source : refs[from] > 0 ? source * refs[from] : null
    if (bpm === null || to === 'bpm') return bpm
    return refs[to] > 0 ? bpm / refs[to] : null
  }

  // Leaves the target as written when it cannot be converted
  const writeAs = (to: 'bpm' | 'lthr' | 'maxHr', units: string) => {
    const apply = (value: number) => {
      const converted = convert(value, to)
      if (converted === null) return null
      return to === 'bpm' ? Math.round(converted) : Math.max(0, converted)
    }
    if (target.range) {
      const start = apply(target.range.start)
      const end = apply(target.range.end)
      if (start === null || end === null) return false
      target.range = { start, end }
    } else if (typeof target.value === 'number') {
      const value = apply(target.value)
      if (value === null) return false
      target.value = value
    }
    target.units = units
    return true
  }

  if (mode === 'bpm') {
    if (writeAs('bpm', 'bpm')) step.heartRate = target
    return
  }

  if (mode === 'percentMaxHr') {
    if (writeAs('maxHr', 'HR')) {
      step.heartRate = applyPreferRange(target, targetFormatPolicy.heartRate.preferRange)
    }
    return
  }

  if (mode === 'zone') {
    const midpoint = targetMidpoint(target)
    if (midpoint !== null) {
      const bpm = convert(midpoint, 'bpm')
      const zoneIdx = bpm === null ? null : inferZoneIndexFromBounds(bpm, refs.hrZones)
      if (zoneIdx && refs.hrZones[zoneIdx - 1]) {
        const zone = refs.hrZones[zoneIdx - 1]
        target.range = {
          start: Math.round(Number(zone.min || bpm)),
          end: Math.round(Number(zone.max || bpm))
        }
        target.value = undefined
        target.units = 'bpm'
        step.heartRate = target
        return
      }
    }
  }

  // percentLthr (default fallback)
  if (writeAs('lthr', 'LTHR')) {
    step.heartRate = applyPreferRange(target, targetFormatPolicy.heartRate.preferRange)
  }
}

function normalizePowerTarget(
  step: any,
  targetFormatPolicy: TargetFormatPolicy,
  refs: { ftp: number; powerZones: any[] }
) {
  const original = toTargetObject(step.power)
  if (!original) return
  const target = { ...original }
  const ftp = refs.ftp > 0 ? refs.ftp : 0
  const mode = targetFormatPolicy.power.mode
  let originalUnits = String(original.units || '')
    .trim()
    .toLowerCase()

  // A zone number is not a wattage or a fraction: convert through the zone bounds or keep it
  if (originalUnits.includes('zone')) {
    const bounds = zoneBounds(original, refs.powerZones)
    if (mode === 'zone' || !bounds || (mode !== 'watts' && !ftp)) return
    target.range = bounds
    target.value = undefined
    originalUnits = 'w'
  }

  const isRelative = (value: number) =>
    originalUnits.includes('%') ||
    (originalUnits !== 'w' && originalUnits !== 'watts' && value <= 3)
  // Both return null when the conversion needs an FTP the athlete does not have
  const toWatts = (value: number): number | null => {
    if (!Number.isFinite(value) || value <= 0) return 0
    if (!isRelative(value)) return value
    return ftp ? (value > 3 ? value / 100 : value) * ftp : null
  }
  const toFraction = (value: number): number | null => {
    if (!Number.isFinite(value) || value <= 0) return 0
    if (isRelative(value)) return value > 3 ? value / 100 : value
    return ftp ? value / ftp : null
  }
  const writeAs = (convert: (value: number) => number | null, units: string) => {
    if (target.range) {
      const start = convert(target.range.start)
      const end = convert(target.range.end)
      if (start === null || end === null) return false
      target.range = { start, end }
    } else if (typeof target.value === 'number') {
      const value = convert(target.value)
      if (value === null) return false
      target.value = value
    }
    target.units = units
    return true
  }
  const roundedWatts = (value: number) => {
    const watts = toWatts(value)
    return watts === null ? null : Math.round(watts)
  }

  if (mode === 'watts' && writeAs(roundedWatts, 'w')) {
    step.power = target
    return
  }

  if (mode === 'zone') {
    const midpoint = targetMidpoint(target)
    const watts = midpoint === null ? null : toWatts(midpoint)
    const zoneIdx = watts === null ? null : inferZoneIndexFromBounds(watts, refs.powerZones)
    if (zoneIdx) {
      target.value = zoneIdx
      target.range = undefined
      target.units = 'power_zone'
      step.power = target
      return
    }
  }

  // percentFtp. Watts stay watts when there is no FTP to relate them to.
  if (writeAs(toFraction, '%')) {
    // A fraction above 3 would be read as a whole percentage on the next save or export.
    if (target.range && Math.max(target.range.start, target.range.end) > 3) {
      target.range = { start: target.range.start * 100, end: target.range.end * 100 }
    } else if (target.value > 3) {
      target.value *= 100
    }
    step.power = applyPreferRange(target, targetFormatPolicy.power.preferRange)
  } else {
    target.units = 'w'
    step.power = target
  }
}

function normalizePaceTarget(
  step: any,
  targetFormatPolicy: TargetFormatPolicy,
  refs: { thresholdPace: number; paceZones: any[] }
) {
  const original = toTargetObject(step.pace)
  if (!original) return
  // A written split is a pace per 100 m or yards, which the swimmer reads as it is.
  if (matchesSplit(step)) return
  const target = { ...original }
  const thresholdPace = refs.thresholdPace > 0 ? refs.thresholdPace : 0
  const mode = targetFormatPolicy.pace.mode

  // A zone number is not a speed: convert through the zone bounds or keep it
  if (
    String(original.units || '')
      .toLowerCase()
      .includes('zone')
  ) {
    const bounds = zoneBounds(original, refs.paceZones)
    if (!bounds) return
    target.range = bounds
    target.value = undefined
    target.units = 'm/s'
    step.pace = target
    if (mode === 'zone') return
  }
  // Without a threshold pace a speed cannot be made relative, so it stays a speed
  const units = String(target.units || '')
  if (!thresholdPace && (units.includes('/') || isSpeedUnit(units))) return

  if (mode === 'absolutePace' && thresholdPace > 0) {
    const toMinPerKm = (value: number) => {
      const metersPerSecond = paceValueToMps(value, target.units, thresholdPace)
      const secondsPerKm = 1000 / Math.max(0.01, metersPerSecond || thresholdPace)
      return Number((secondsPerKm / 60).toFixed(2))
    }
    if (target.range) {
      target.range = {
        start: toMinPerKm(target.range.start),
        end: toMinPerKm(target.range.end)
      }
    } else if (typeof target.value === 'number') {
      target.value = toMinPerKm(target.value)
    }
    target.units = '/km'
    step.pace = target
    return
  }

  if (mode === 'zone' && Array.isArray(refs.paceZones) && refs.paceZones.length > 0) {
    const midpoint = targetMidpoint(target)
    if (midpoint !== null) {
      const normalizedUnits = String(target.units || '')
        .trim()
        .toLowerCase()
      const explicitZone = normalizedUnits.includes('zone')
        ? Math.max(1, Math.round(midpoint))
        : null
      const paceMps = explicitZone ? null : paceValueToMps(midpoint, target.units, thresholdPace)
      const zoneIdx =
        explicitZone ||
        (paceMps !== null ? inferZoneIndexFromBounds(paceMps, refs.paceZones) : null)
      if (zoneIdx && refs.paceZones[zoneIdx - 1]) {
        const zone = refs.paceZones[zoneIdx - 1]
        target.range = {
          start: Number(zone.min || paceMps || midpoint),
          end: Number(zone.max || paceMps || midpoint)
        }
        target.value = undefined
        target.units = 'm/s'
        step.pace = target
        return
      }
    }
  }

  // percentPace
  if (thresholdPace > 0) {
    const normalizedUnits = String(target.units || '')
      .trim()
      .toLowerCase()
    const hasExplicitPaceUnit =
      normalizedUnits.includes('/') ||
      normalizedUnits === '%pace' ||
      normalizedUnits === 'percentpace' ||
      isSpeedUnit(normalizedUnits)
    const toRelative = (value: number) => {
      if (!hasExplicitPaceUnit && isSpeedInMixedRange(step, value, thresholdPace)) {
        return value / thresholdPace
      }
      const metersPerSecond = paceValueToMps(value, target.units, thresholdPace)
      if (metersPerSecond !== null) return metersPerSecond / thresholdPace
      return value
    }
    if (target.range) {
      target.range = {
        start: Math.max(0, toRelative(target.range.start)),
        end: Math.max(0, toRelative(target.range.end))
      }
    } else if (typeof target.value === 'number') {
      target.value = Math.max(0, toRelative(target.value))
    }
  }
  target.units = 'Pace'
  step.pace = applyPreferRange(target, targetFormatPolicy.pace.preferRange)
}

function normalizeCadenceTarget(step: any, targetFormatPolicy: TargetFormatPolicy) {
  const mode = targetFormatPolicy.cadence.mode
  if (mode === 'none') {
    delete step.cadence
    delete step.cadenceRange
    return
  }
  if (mode === 'rpmRange') {
    if (!step.cadenceRange && typeof step.cadence === 'number') {
      step.cadenceRange = {
        start: Math.max(1, step.cadence - 3),
        end: Math.max(step.cadence, step.cadence + 3)
      }
      delete step.cadence
    }
    return
  }
  // rpm (single value)
  if (!step.cadence && step.cadenceRange) {
    const start = Number(step.cadenceRange.start || 0)
    const end = Number(step.cadenceRange.end || 0)
    if (start > 0 || end > 0) step.cadence = Math.round((start + end) / 2)
    delete step.cadenceRange
  }
}

export function applyTargetPolicyToStep(
  step: any,
  targetPolicy: TargetPolicy,
  options: { keepPrimaryTarget?: boolean } = {}
) {
  // A metric missing from the policy (swim) is forbidden, even if the model returned it.
  if (!targetPolicy.fallbackOrder.includes('power')) delete step.power
  // A written split needs no threshold pace.
  if (!targetPolicy.fallbackOrder.includes('pace') && !matchesSplit(step)) {
    delete step.pace
    const split = splitPaceTarget(step)
    if (split) step.pace = split
  }

  const candidateMetrics: TargetStepMetric[] = targetPolicy.fallbackOrder
    .filter((metric) => ['power', 'heartRate', 'pace', 'rpe'].includes(metric))
    .map((metric) => metric as TargetStepMetric)

  // 1. Determine search order
  const orderedMetrics: TargetStepMetric[] = []
  const policyPrimary = targetPolicy.primaryMetric as TargetStepMetric

  if (targetPolicy.strictPrimary) {
    orderedMetrics.push(policyPrimary)
  } else {
    // If step already has a valid primaryTarget with data, prioritize it when strict primary is off.
    const currentPrimary = step.primaryTarget as TargetStepMetric
    if (currentPrimary && hasMetricTarget(step, currentPrimary)) {
      orderedMetrics.push(currentPrimary)
    }

    // Then add policy primary if not already added
    if (!orderedMetrics.includes(policyPrimary)) {
      orderedMetrics.push(policyPrimary)
    }
  }

  // Then add the rest of the candidates
  candidateMetrics.forEach((m) => {
    if (!orderedMetrics.includes(m)) orderedMetrics.push(m)
  })

  // A target the athlete chose by hand goes before the configured primary.
  const chosen = step.primaryTarget as TargetStepMetric
  const keepsChosen =
    Boolean(options.keepPrimaryTarget) &&
    candidateMetrics.includes(chosen) &&
    // Kept without a value too: the save then reports it instead of putting another one back.
    (hasMetricTarget(step, chosen) || Boolean(step[chosen]?.unresolved))

  // The written split of a swim is a target, so the step needs no default one.
  const keepsSplit =
    targetPolicy.strictPrimary &&
    Boolean(matchesSplit(step)) &&
    !hasMetricTarget(step, policyPrimary)

  // 2. Find the first metric that actually has data. In strict mode the configured
  // primary remains authoritative even when generation returned only fallback data.
  let selectedMetric = keepsChosen
    ? chosen
    : keepsSplit
      ? 'pace'
      : targetPolicy.strictPrimary
        ? policyPrimary
        : orderedMetrics.find((metric) => hasMetricTarget(step, metric))

  if (keepsChosen && step[chosen]?.unresolved) {
    // No default value: it would stand for what the athlete typed.
    selectedMetric = chosen
  } else if (!selectedMetric) {
    // Fallback if nothing found: use policy primary or first candidate
    selectedMetric = policyPrimary || candidateMetrics[0] || 'heartRate'
    ensureMetricTarget(step, selectedMetric, defaultMetricValue(step?.type))
  } else {
    // Ensure the selected metric is fully formed
    ensureMetricTarget(step, selectedMetric, defaultMetricValue(step?.type))
  }

  // 3. Enforce single-target if required
  if (targetPolicy.strictPrimary || !targetPolicy.allowMixedTargetsPerStep) {
    removeOtherMetricTargets(step, selectedMetric)
  }

  step.primaryTarget = selectedMetric
}

export const applyRunTargetPolicyToStep = applyTargetPolicyToStep

export function applyTargetFormatPolicyToStep(
  step: any,
  formatPolicy: TargetFormatPolicy,
  refs: {
    ftp: number
    lthr: number
    maxHr: number
    thresholdPace: number
    hrZones: any[]
    powerZones: any[]
    paceZones: any[]
  },
  /** What somebody typed stays a single value. Device exports put a range around it themselves. */
  { keepSingleValues = false } = {}
) {
  const { heartRate, power, pace } = formatPolicy
  const targetFormatPolicy = keepSingleValues
    ? {
        ...formatPolicy,
        heartRate: { ...heartRate, preferRange: false },
        power: { ...power, preferRange: false },
        pace: { ...pace, preferRange: false }
      }
    : formatPolicy
  normalizeHeartRateTarget(step, targetFormatPolicy, {
    lthr: refs.lthr,
    maxHr: refs.maxHr,
    hrZones: refs.hrZones
  })
  normalizePowerTarget(step, targetFormatPolicy, { ftp: refs.ftp, powerZones: refs.powerZones })
  normalizePaceTarget(step, targetFormatPolicy, {
    thresholdPace: refs.thresholdPace,
    paceZones: refs.paceZones
  })
  flattenWarmupCooldownPaceWhenPreferRange(step, formatPolicy)
  normalizeCadenceTarget(step, targetFormatPolicy)
}

export function buildPlannedWorkoutSettingsSnapshot(
  sportSettings: any,
  resolvedMetrics: { ftp: number; lthr: number; maxHr: number },
  targetPolicy: TargetPolicy,
  targetFormatPolicy: TargetFormatPolicy
) {
  return {
    version: 1,
    capturedAt: new Date().toISOString(),
    profile: {
      id: sportSettings?.id || null,
      name: sportSettings?.name || null,
      source: sportSettings?.source || null,
      externalId: sportSettings?.externalId || null,
      types: Array.isArray(sportSettings?.types) ? [...sportSettings.types] : [],
      isDefault: Boolean(sportSettings?.isDefault)
    },
    thresholds: {
      ftp: resolvedMetrics.ftp || null,
      lthr: resolvedMetrics.lthr || null,
      maxHr: resolvedMetrics.maxHr || null,
      restingHr: sportSettings?.restingHr || null,
      thresholdPace: sportSettings?.thresholdPace || null
    },
    defaults: {
      warmupTime: sportSettings?.warmupTime || null,
      cooldownTime: sportSettings?.cooldownTime || null,
      hrLoadType: sportSettings?.hrLoadType || null
    },
    zones: {
      power: cloneZones(sportSettings?.powerZones),
      heartRate: cloneZones(sportSettings?.hrZones),
      pace: cloneZones(sportSettings?.paceZones)
    },
    loadPreference: toLegacyLoadPreference(targetPolicy.fallbackOrder),
    targetPolicy,
    targetFormatPolicy
  }
}

export function buildPlannedWorkoutGenerationContext(input: {
  operation: 'generate' | 'adjust'
  generatorMode?: string
  workout: any
  targetPolicy: TargetPolicy
  targetFormatPolicy: TargetFormatPolicy
  loadPreference: string
  timezone: string
  model: string
  recentWorkoutsCount: number
  goal?: string
  phase?: string
  focus?: string
  persona?: string
  contextProfile?: string
  adjustments?: any
}) {
  return {
    version: 1,
    generatedAt: new Date().toISOString(),
    operation: input.operation,
    generatorMode: input.generatorMode || 'legacy_json',
    model: input.model,
    timezone: input.timezone,
    workout: {
      id: input.workout?.id,
      type: input.workout?.type || null,
      title: input.workout?.title || null,
      date: input.workout?.date ? new Date(input.workout.date).toISOString() : null,
      durationSec: input.workout?.durationSec || null,
      intensity: input.workout?.workIntensity || null
    },
    context: {
      goal: input.goal || null,
      phase: input.phase || null,
      focus: input.focus || null,
      persona: input.persona || null,
      recentWorkoutsCount: input.recentWorkoutsCount,
      contextProfile: input.contextProfile || null
    },
    targeting: {
      loadPreference: input.loadPreference,
      targetPolicy: input.targetPolicy,
      targetFormatPolicy: input.targetFormatPolicy
    },
    adjustments: input.adjustments || null
  }
}
