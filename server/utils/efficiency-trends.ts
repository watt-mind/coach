import { format } from 'date-fns'
import { sportFamily } from '../../shared/sport-family'
import { adaptiveSport } from '../../shared/adaptive-sports'

/** Below this the warm-up, in which the heart lags behind the effort, is most of the session. */
const MIN_SECONDS = 20 * 60
/** Normalized to average power. More is a race or intervals, where the average pulse says little. */
const MAX_VARIABILITY = 1.2
/** Meters of climbing per kilometer: beyond this the pace of a run says little about the effort. */
const MAX_RUN_CLIMB = 15

export type EfficiencyMetric = 'power' | 'pace'

export interface EfficiencyWorkout {
  id?: string
  date: string | Date
  type?: string | null
  durationSec?: number | null
  distanceMeters?: number | null
  elevationGain?: number | null
  normalizedPower?: number | null
  averageWatts?: number | null
  averageHr?: number | null
  rawJson?: unknown
}

const ADAPTIVE_SPORTS = { handcycle: 'Handcycle', wheelchair: 'Wheelchair' }

/** One name for all spellings of a sport. */
function sportOf(type: string | null | undefined) {
  const adaptive = adaptiveSport(type)
  return adaptive ? ADAPTIVE_SPORTS[adaptive] : (sportFamily(type) ?? type)
}

const powerOf = (w: EfficiencyWorkout) => w.normalizedPower || w.averageWatts || 0

function canMeasure(w: EfficiencyWorkout, metric: EfficiencyMetric) {
  if (!w.averageHr) return false
  if (metric === 'power') return powerOf(w) > 0
  return sportFamily(w.type) === 'Run' && (w.distanceMeters ?? 0) > 0 && (w.durationSec ?? 0) > 0
}

function isComparable(w: EfficiencyWorkout, metric: EfficiencyMetric) {
  if (!canMeasure(w, metric) || (w.durationSec ?? 0) < MIN_SECONDS) return false
  // Also for pace: an interval run stays one, whatever it is measured by
  if (w.normalizedPower && w.averageWatts && w.normalizedPower / w.averageWatts > MAX_VARIABILITY)
    return false
  return metric === 'power' || (w.elevationGain ?? 0) / (w.distanceMeters! / 1000) <= MAX_RUN_CLIMB
}

/**
 * The sessions whose efficiency can be compared with each other: one sport, measured one way, long
 * and even enough. Power per heartbeat of a run and of a ride are different scales, so a trend over
 * both would follow the mix of sports. Without a choice of the athlete, the sport with the most such
 * sessions counts.
 */
export function selectComparableEfforts(workouts: EfficiencyWorkout[]) {
  const bySport = new Map<string, EfficiencyWorkout[]>()
  for (const workout of workouts) {
    const sport = sportOf(workout.type)
    if (sport) bySport.set(sport, [...(bySport.get(sport) ?? []), workout])
  }

  let selected: {
    sport: string
    metric: EfficiencyMetric
    efforts: EfficiencyWorkout[]
    total: number
  } | null = null
  for (const [sport, own] of bySport) {
    // Power first: it is the better measure when both have as many sessions
    for (const metric of ['power', 'pace'] as const) {
      const total = own.filter((w) => canMeasure(w, metric)).length
      const efforts = own.filter((w) => isComparable(w, metric))
      const isBetter =
        !selected ||
        efforts.length > selected.efforts.length ||
        (efforts.length === selected.efforts.length && total > selected.total)
      if (total > 0 && isBetter) selected = { sport, metric, efforts, total }
    }
  }
  return selected ?? { sport: null, metric: null, efforts: [], total: 0 }
}

export function buildEfficiencyTrendData(
  workouts: EfficiencyWorkout[],
  metric: EfficiencyMetric = 'power'
) {
  return workouts.map((w) => {
    const workoutDate = new Date(w.date)
    const hr = w.averageHr || 1
    const metersPerMinute = ((w.distanceMeters ?? 0) * 60) / (w.durationSec || 1)

    let decoupling = null
    if (w.rawJson && typeof w.rawJson === 'object' && !Array.isArray(w.rawJson)) {
      const rawJson = w.rawJson as Record<string, any>
      if (rawJson.decoupling) decoupling = rawJson.decoupling
      if (rawJson.aerobic_decoupling) decoupling = rawJson.aerobic_decoupling
    }

    return {
      workoutId: w.id ?? null,
      date: format(workoutDate, 'yyyy-MM-dd'),
      timestamp: workoutDate.toISOString(),
      efficiencyFactor: metric === 'power' ? parseFloat((powerOf(w) / hr).toFixed(2)) : null,
      metersPerBeat: metric === 'pace' ? parseFloat((metersPerMinute / hr).toFixed(3)) : null,
      decoupling,
      normalizedPower: w.normalizedPower,
      averageHr: w.averageHr
    }
  })
}
