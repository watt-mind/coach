/**
 * One reading of a stored step for the charts and every export. Older and imported steps can say
 * the same thing in several ways: a target without a unit, a ramp flag on the step or on its target,
 * a cadence as an object, or a target that only the set around the step has.
 */
import { withPlausibleHeartRateUnit } from './heart-rate-units'

export type StepIntensity = 'warmup' | 'cooldown' | 'recovery' | 'rest' | 'interval' | 'active'

export function stepIntensity(type: unknown): StepIntensity {
  const name = String(type || '').toLowerCase()
  if (name.includes('warm')) return 'warmup'
  if (name.includes('cool')) return 'cooldown'
  if (name.includes('recover')) return 'recovery'
  if (name.includes('rest')) return 'rest'
  if (name.includes('interval')) return 'interval'
  return 'active'
}

const isRecovery = (step: any) => ['rest', 'recovery'].includes(stepIntensity(step?.type))

/**
 * A power or heart rate without a unit is a share of the threshold up to 3, as 0.85. A larger number
 * is in watts or bpm: read as a percentage, 200 W would become twice the FTP.
 */
export function withReadUnit<T>(target: T, metric: 'power' | 'heartRate'): T {
  const { units, value, range } = (target || {}) as Record<string, any>
  if (String(units ?? '').trim()) return target
  const highest = Math.max(...[value, range?.start, range?.end].map((end) => Number(end) || 0))
  return highest > 3 ? { ...target, units: metric === 'power' ? 'w' : 'bpm' } : target
}

function readTarget(stored: any, metric: 'power' | 'heartRate', stepType: unknown): any {
  let target = stored
  if (typeof stored === 'number') target = { value: stored }
  else if (Array.isArray(stored)) {
    const [start, end] = stored
    if (start === undefined) return undefined
    target = end === undefined ? { value: start } : { range: { start, end } }
  } else if (!stored || typeof stored !== 'object') return stored
  else if (!stored.range && stored.start !== undefined && stored.end !== undefined) {
    target = { ...stored, range: { start: stored.start, end: stored.end } }
  }
  if (!target.units && target.range?.units) target = { ...target, units: target.range.units }
  const read = withReadUnit(target, metric)
  return metric === 'heartRate' ? withPlausibleHeartRateUnit(read, stepType) : read
}

/** The cadence in rpm, the middle of it for a range. */
function readCadence({ cadence, cadenceRange }: any): number | undefined {
  const middle = (range: any) => {
    const [start, end] = [Number(range?.start), Number(range?.end)]
    return start > 0 && end > 0 ? Math.round((start + end) / 2) : 0
  }
  const rpm =
    middle(cadenceRange) ||
    Number(cadence?.value) ||
    middle(cadence) ||
    middle(cadence?.range) ||
    Number(cadence)
  return rpm > 0 ? rpm : undefined
}

/**
 * The steps as every reader should take them. A step without a target follows the set around it,
 * except for a rest, which stays open. Reading them twice changes nothing.
 */
export function readPlannedSteps(steps: unknown, set?: any): any[] {
  if (!Array.isArray(steps)) return []
  return steps.map((step) => {
    if (!step || typeof step !== 'object') return step
    const parent = isRecovery(step) ? undefined : set
    const own = {
      power: readTarget(step.power, 'power', step.type),
      heartRate: readTarget(step.heartRate || step.hr, 'heartRate', step.type),
      pace: step.pace
    }
    const read: any = { ...step }
    const assign = (key: string, value: unknown) => {
      if (value || key in step) read[key] = value
    }
    for (const metric of ['power', 'heartRate', 'pace'] as const) {
      const target = own[metric] || parent?.[metric]
      const isRamp = step.ramp === true && target?.range && target.ramp !== true
      assign(metric, isRamp ? { ...target, ramp: true } : target)
    }
    const hasOwnTarget = own.power || own.heartRate || own.pace
    assign('primaryTarget', step.primaryTarget || (!hasOwnTarget && parent?.primaryTarget))
    assign('cadence', readCadence(step) ?? parent?.cadence)
    if (Number(step.durationSec) > 0) read.durationSeconds = Number(step.durationSec)
    if (Array.isArray(step.steps)) read.steps = readPlannedSteps(step.steps, read)
    return read
  })
}
