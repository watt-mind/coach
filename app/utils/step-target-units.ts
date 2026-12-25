export type StepMetric = 'power' | 'hr' | 'pace'

export function getTargetForMetric(step: any, metric: StepMetric) {
  if (metric === 'power') return step?.power
  if (metric === 'hr') return step?.heartRate
  return step?.pace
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
