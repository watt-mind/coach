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

/** Single values used to be saved as a range of 2 % on either side: 98 to 102 for 100. */
const WIDENED_PERCENT = 4

/** Whether a range in percent is a single value that was widened when it was saved. */
export function isWidenedValue(target: any, start: number, end: number): boolean {
  return target?.ramp !== true && Math.abs(end - start) <= WIDENED_PERCENT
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
