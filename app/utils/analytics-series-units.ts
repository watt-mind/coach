/** The units of the series of a chart, as its configuration says them. */

const METRIC_UNITS: Record<string, string> = {
  durationSec: 'duration',
  elapsedTimeSec: 'duration',
  tss: 'tss',
  trainingLoad: 'load',
  averageWatts: 'W',
  normalizedPower: 'W',
  averageHr: 'bpm',
  distanceMeters: 'm',
  intensity: '',
  calories: 'kcal',
  efficiencyFactor: '',
  decoupling: '%',
  powerHrRatio: '',
  kilojoules: 'kJ',
  trimp: 'load',
  hrLoad: 'load',
  workAboveFtp: 'kJ',
  caloriesGoal: 'kcal',
  protein: 'g',
  proteinGoal: 'g',
  carbs: 'g',
  carbsGoal: 'g',
  fat: 'g',
  fatGoal: 'g',
  fiber: 'g',
  sugar: 'g',
  waterMl: 'ml',
  overallScore: 'score',
  macroBalanceScore: 'score',
  qualityScore: 'score',
  adherenceScore: 'score',
  hydrationScore: 'score',
  startingGlycogenPercentage: '%',
  endingGlycogenPercentage: '%',
  startingFluidDeficit: 'L',
  endingFluidDeficit: 'L',
  hrv: 'ms',
  restingHr: 'bpm',
  sleepHours: 'h',
  sleepScore: '%',
  recoveryScore: '%',
  readiness: '%',
  weight: 'kg',
  ctl: 'load',
  atl: 'load',
  tsb: 'load'
}

/** A count has no unit of the counted field: 3 sessions, not 3 seconds. */
export function metricUnit(config: any, index: number): string {
  const metric = config.metrics?.[index]
  if (!metric?.field) return ''
  return metric.aggregation === 'count' ? 'sessions' : METRIC_UNITS[metric.field] || ''
}

/** Whether "first series minus second" means something: one unit, and values along one axis. */
export function canShowDifference(config: any): boolean {
  // The points of a scatter chart have no shared axis to subtract along.
  if (config.visualType === 'scatter') return false

  const fields = config.analysis?.fields ?? config.metrics?.map((metric: any) => metric.field)
  const [first, second] = [0, 1].map((series) => {
    // With one field the second series is the same one again, such as for another athlete.
    const index = fields?.length === 1 ? 0 : series
    const unit = config.units?.datasets?.[index] || metricUnit(config, index)
    const field = fields?.[index] ?? config.analysis?.field ?? config.comparison?.field
    // TSS is a training load. Without a unit, only the same field is comparable.
    return unit === 'tss' ? 'load' : unit || `field:${field ?? ''}`
  })
  return first === second
}
