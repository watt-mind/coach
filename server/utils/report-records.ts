import { getStressScore } from '../../shared/training-load'
import { getTimestampDateKey } from './date'

/** The summary and the file of one activity differ a little, and each sync can write both. */
const SOURCE_TOLERANCE = 0.03

type Figures = (string | number | null)[]

const workoutFigures = (workout: any): Figures => [
  workout.type ?? null,
  workout.durationSec ?? null,
  workout.distanceMeters ?? null,
  workout.averageWatts ?? null,
  getStressScore(workout),
  workout.averageHr ?? null,
  workout.maxHr ?? null,
  workout.normalizedPower ?? null,
  workout.elevationGain ?? null
]
const nutritionFigures = (day: any): Figures => [day.calories, day.protein, day.carbs, day.fat]

/**
 * The analysis of a report with the figures of the records it describes. Every sync, analysis and
 * fueling plan moves `updatedAt` of a record, so only the figures tell whether one was changed.
 * `timezone` is the one its period was counted in, which the athlete may leave later.
 */
export function withRecordFigures<T extends object>(
  analysis: T,
  {
    workouts = [],
    nutrition = [],
    timezone
  }: { workouts?: any[]; nutrition?: any[]; timezone?: string }
) {
  const record_figures: Record<string, Figures> = {}
  for (const workout of workouts) record_figures[workout.id] = workoutFigures(workout)
  for (const day of nutrition) record_figures[day.id] = nutritionFigures(day)
  return { ...analysis, record_figures, ...(timezone && { timezone }) }
}

/** The analysis as clients get it. */
export function withoutRecordFigures(analysis: unknown) {
  if (!analysis || typeof analysis !== 'object' || Array.isArray(analysis)) return analysis
  const {
    record_figures: _figures,
    timezone: _timezone,
    ...rest
  } = analysis as Record<string, unknown>
  return rest
}

function isChanged(before: Figures | undefined, now: Figures, tolerance: number) {
  if (!before) return false
  return now.some((value, index) => {
    // Older reports only captured the first few figures.
    if (index >= before.length) return false
    const old = before[index]
    if (typeof value === 'string' || typeof old === 'string') return value !== old
    const [a, b] = [old ?? 0, value ?? 0]
    return Math.abs(a - b) > Math.max(1, Math.max(a, b) * tolerance)
  })
}

/**
 * Whether a record used by the report was changed, merged or deleted.
 * Reports written without figures only tell about merges.
 */
export function haveRecordsChanged(report: {
  dateRangeStart: Date
  dateRangeEnd: Date
  analysisJson?: unknown
  workouts?: { workout: any }[]
  nutrition?: { nutrition: any }[]
}) {
  const { record_figures: figures, timezone } = (report.analysisJson ?? {}) as {
    record_figures?: Record<string, Figures>
    timezone?: string
  }
  if (figures) {
    const linked = new Set([
      ...(report.workouts ?? []).map(({ workout }) => workout.id),
      ...(report.nutrition ?? []).map(({ nutrition }) => nutrition.id)
    ])
    if (Object.keys(figures).some((id) => !linked.has(id))) return true
    if (timezone) {
      const { dateRangeStart, dateRangeEnd } = report
      for (const { workout } of report.workouts ?? []) {
        const { date } = workout
        if (date >= dateRangeStart && date <= dateRangeEnd) continue
        // A report requested before midnight can still include the rest of its last day.
        const boundary = date < dateRangeStart ? dateRangeStart : dateRangeEnd
        if (getTimestampDateKey(date, timezone) !== getTimestampDateKey(boundary, timezone))
          return true
      }
    }
  }
  return (
    Boolean(
      report.workouts?.some(
        ({ workout }) =>
          workout.isDuplicate ||
          isChanged(figures?.[workout.id], workoutFigures(workout), SOURCE_TOLERANCE)
      )
    ) ||
    Boolean(
      report.nutrition?.some(({ nutrition }) =>
        isChanged(figures?.[nutrition.id], nutritionFigures(nutrition), 0)
      )
    )
  )
}
