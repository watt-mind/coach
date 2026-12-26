import { isSpeedUnit } from '#shared/pace-units'

export type StepMetric = 'power' | 'hr' | 'pace'

export function getTargetForMetric(step: any, metric: StepMetric) {
  if (metric === 'power') return step?.power
  if (metric === 'hr') return step?.heartRate
  return step?.pace
}

/** The metric whose target a step shows: the wanted one, or the only kind of target it has. */
export function getStepMetric(step: any, wanted: StepMetric): StepMetric {
  if (getTargetForMetric(step, wanted)) return wanted
  return (
    (['power', 'hr', 'pace'] as const).find((metric) => getTargetForMetric(step, metric)) ?? wanted
  )
}

/** Single values used to be saved as a range of 0.02 on either side: 0.98 to 1.02 for 1. */
const WIDENED_SHARE = 0.04

/**
 * Whether the range of a target is a single value that was widened when it was saved. A range that
 * someone entered says whether it is a ramp. The widened one does not, except for a rest, where
 * saving adds that.
 */
export function isWidenedValue(target: any, stepType?: string): boolean {
  if (target?.ramp !== undefined && !(target?.ramp === false && stepType === 'Rest')) return false
  const units = String(target?.units || '').toLowerCase()
  const isAbsolute = ['w', 'watts', 'bpm'].includes(units) || isSpeedUnit(units) || /\//.test(units)
  const shares = target?.relativeToThreshold
  const [start, end] =
    shares && target.kind !== 'absolute'
      ? [shares.min, shares.max]
      : isAbsolute
        ? []
        : [target?.range?.start, target?.range?.end]
  return Math.abs(Number(end) - Number(start) - WIDENED_SHARE) < 1e-6
}

/** The unit of a target that has no reference threshold, so that it cannot be a percentage. */
export function getUnconvertibleUnit(
  target: any,
  metric: StepMetric,
  settings: { sportSettings?: any; userFtp?: number }
): 'w' | 'bpm' | 'm/s' | null {
  const units = String(target?.units || '').toLowerCase()
  const { sportSettings, userFtp } = settings
  if (metric === 'power') {
    if (units !== 'w' && units !== 'watts') return null
    return sportSettings?.ftp || userFtp ? null : 'w'
  }
  if (metric === 'hr') return units !== 'bpm' || sportSettings?.lthr ? null : 'bpm'
  return units !== 'm/s' || sportSettings?.thresholdPace ? null : 'm/s'
}
