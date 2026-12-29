import type { H3Event } from 'h3'
import { createError, getQuery } from 'h3'
import { workoutRepository } from '../repositories/workoutRepository'
import { getServerSession } from '../session'
import { getEndOfDayUTC, getStartOfDaysAgoUTC, getStartOfYearUTC, getUserTimezone } from '../date'
import { parseTagQueryParam } from '../workout-tags'

// Reviewed in CW-656 and kept the same for every duration.
// 30 days: aerobic power falls measurably within 4 weeks without training
//   (Mujika & Padilla 2000), so a near-best effort in that time is still current.
// 90 days: well inside the ~6 months for which formal test values stay useful
//   (Leo et al. 2022, power profiling review).
const FRESHNESS_THRESHOLDS = {
  fresh: 30,
  aging: 90
}
// Repeated maximal tests differ by 0.9-2% (Hopkins et al. 2001), so two equal efforts can
// be up to about 3% apart. A lower bar would also accept efforts that were not near-best.
const VALIDATION_PCT = 0.97

type FreshnessState = 'fresh' | 'aging' | 'stale' | 'unknown'

interface CurveWorkout {
  id: string
  date: Date
  type?: string | null
}

export interface CurvePoint {
  /** The duration or distance of the effort. */
  target: number
  /** What was reached: higher is better. */
  value: number
  bestDate: Date | null
  lastValidatingDate: Date | null
  daysSince: number | null
  freshnessState: FreshnessState
}

function getDaysSince(date: Date | null, now: Date): number | null {
  if (!date) return null
  const msInDay = 24 * 60 * 60 * 1000
  // An entry without a time can be a few hours ahead, at noon of today.
  return Math.max(0, Math.floor((now.getTime() - date.getTime()) / msInDay))
}

function getFreshnessState(daysSince: number | null): FreshnessState {
  if (daysSince === null) return 'unknown'
  if (daysSince <= FRESHNESS_THRESHOLDS.fresh) return 'fresh'
  if (daysSince <= FRESHNESS_THRESHOLDS.aging) return 'aging'
  return 'stale'
}

/**
 * The best effort for each target in one set of workouts, and how long ago the athlete last came
 * near it. `reference` is the curve that counts as the best, by default this one.
 */
function buildCurve(
  workouts: CurveWorkout[],
  targets: readonly number[],
  valuesByWorkout: Map<string, number[]>,
  now: Date,
  reference?: CurvePoint[]
): CurvePoint[] {
  return targets
    .map((target, index) => {
      const efforts = workouts.flatMap((workout) => {
        const value = valuesByWorkout.get(workout.id)?.[index] ?? 0
        return value > 0 ? [{ value, date: new Date(workout.date) }] : []
      })
      let best: (typeof efforts)[number] | null = null
      for (const effort of efforts) if (!best || effort.value > best.value) best = effort

      // Compared with a settled best: against a running one every workout would validate itself
      // (CW-380), and the date would be that of the most recent workout.
      const known = reference?.find((point) => point.target === target)
      const threshold = (known?.value || best?.value || 0) * VALIDATION_PCT
      let lastValidatingDate: Date | null = null
      for (const { value, date } of efforts) {
        if (value >= threshold && (!lastValidatingDate || date > lastValidatingDate))
          lastValidatingDate = date
      }
      lastValidatingDate ??= known?.lastValidatingDate ?? null

      const daysSince = getDaysSince(lastValidatingDate, now)
      return {
        target,
        value: best?.value ?? 0,
        bestDate: best?.date ?? null,
        lastValidatingDate,
        daysSince,
        freshnessState: getFreshnessState(daysSince)
      }
    })
    .filter((point) => point.value > 0)
}

/** The curves of the Performance page: the best efforts of its period next to those of all time. */
export async function readBestEffortCurves(
  event: H3Event,
  options: {
    targets: readonly number[]
    where: (sport: string | undefined) => Record<string, unknown> | undefined
    /** For what the database can't tell by the type alone. */
    counts?: (type: string | null | undefined) => boolean
    /** One value per target for each workout, higher is better and 0 is none. */
    readValues: (userId: string, workoutIds: string[]) => Promise<Map<string, number[]>>
  }
) {
  const session = await getServerSession(event)
  const userId = (session?.user as any)?.id
  if (!userId) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized'
    })
  }

  const { days, sport, tags } = getQuery(event)
  const now = new Date()
  const timezone = await getUserTimezone(userId)

  let startDate: Date
  if (days === '3650' || days === 'ALL') {
    startDate = new Date(0)
  } else if (days === 'YTD') {
    startDate = getStartOfYearUTC(timezone)
  } else {
    startDate = getStartOfDaysAgoUTC(timezone, (Number(days) || 90) - 1)
  }

  // Single query over the whole history; current-period workouts are filtered from it in memory.
  const found: CurveWorkout[] = await workoutRepository.getForUser(userId, {
    // A workout entered without a time sits at noon of its day, also before noon.
    endDate: getEndOfDayUTC(timezone, now),
    tags: parseTagQueryParam(tags),
    includeDuplicates: false,
    where: options.where(!sport || sport === 'all' ? undefined : String(sport)),
    select: { id: true, date: true, ...(options.counts && { type: true }) }
  })
  const { counts } = options
  const workouts = counts ? found.filter(({ type }) => counts(type)) : found

  const values = await options.readValues(
    userId,
    workouts.map(({ id }) => id)
  )
  const allTime = buildCurve(workouts, options.targets, values, now)
  const current = buildCurve(
    workouts.filter(({ date }) => new Date(date) >= startDate),
    options.targets,
    values,
    now,
    allTime
  )

  return {
    current,
    allTime,
    freshness: {
      thresholdsDays: FRESHNESS_THRESHOLDS,
      validationPct: VALIDATION_PCT
    }
  }
}
