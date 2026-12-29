import { prisma } from '../db'
import {
  addDays,
  calculatePMCForDateRange,
  getCurrentFitnessSummary,
  getInitialPMCValues
} from '../training-stress'
import { getUserLocalDate } from '../date'
import { usesExactProviderLoads } from '../period-loads'
import { rangeDays, usableTimezone } from './local-days'
import { bucketOf } from './chart-buckets'

export const LOAD_FIELDS = ['ctl', 'atl', 'tsb'] as const
type LoadField = (typeof LOAD_FIELDS)[number]

const MAX_DAYS = 3650

interface LoadMetric {
  field: string
  aggregation: 'sum' | 'avg' | 'max' | 'min' | 'count'
}

interface LoadFilter {
  field: string
  operator: 'equals' | 'in' | 'gt' | 'lt'
  values: number[]
}

/**
 * The calendar day of the athlete's first workout or stored fitness. Records with more than ten
 * empty years after them have a wrong date, such as 1970 from a device without a clock.
 */
export async function findFirstLoadDay(userId: string, timezone: string) {
  const [first] = await prisma.$queryRaw<{ date: Date }[]>`
    SELECT "date" FROM (
      SELECT "date", LAG("date") OVER (ORDER BY "date") AS "previous" FROM (
        SELECT (("date" AT TIME ZONE 'UTC') AT TIME ZONE ${usableTimezone(timezone)}::text)::date AS "date"
        FROM "Workout"
        WHERE "userId" = ${userId} AND "isDuplicate" = FALSE AND "date" <= ${new Date()}
        UNION ALL
        SELECT "date" FROM "Wellness"
        WHERE "userId" = ${userId} AND "ctl" IS NOT NULL AND "date" <= ${new Date()}
      ) AS "records"
    ) AS "gaps"
    WHERE "previous" IS NULL OR "date" > "previous" + INTERVAL '10 years'
    ORDER BY "date" DESC
    LIMIT 1`
  return first?.date ?? null
}

/**
 * An athlete's fitness, fatigue and form as the Performance chart shows them, in the row shape of
 * the aggregated analytics query. Stored wellness loads alone miss days and provider corrections.
 */
export async function queryLoadSeries(
  userId: string,
  options: {
    timeRange: { startDate: Date; endDate: Date }
    grouping: 'daily' | 'weekly' | 'monthly'
    metrics: LoadMetric[]
    /** Conditions on the calculated values of a day. */
    filters?: LoadFilter[]
    /** Only these calendar days, as 2026-10-07. */
    days?: Set<string>
  }
) {
  const athlete = await prisma.user.findUnique({
    where: { id: userId },
    select: { timezone: true, dashboardSettings: true }
  })
  const timezone = athlete?.timezone || 'UTC'
  const exactProviderLoads = usesExactProviderLoads(athlete?.dashboardSettings)

  const range = rangeDays(options.timeRange.startDate, options.timeRange.endDate, timezone)
  const today = getUserLocalDate(timezone)
  const last = range.last < today ? range.last : today
  let first = range.first
  const horizon = addDays(last, -MAX_DAYS)
  if (first < horizon) {
    // A range can start long before the athlete did, but no record of theirs is left out.
    const recorded = await findFirstLoadDay(userId, timezone)
    const earliest = recorded && recorded < horizon ? bucketOf(recorded, options.grouping) : horizon
    if (first < earliest) first = earliest
  }
  if (first > last) return []

  const initial = await getInitialPMCValues(userId, first, undefined, { exactProviderLoads })
  const days = await calculatePMCForDateRange(
    first,
    last,
    userId,
    initial.ctl,
    initial.atl,
    undefined,
    { timezone, exactProviderLoads }
  )

  // In adjusted mode, what is still planned for today is left out.
  if (last.getTime() === today.getTime()) {
    const summary = await getCurrentFitnessSummary(userId, undefined, {
      adjustForTodayUncompletedPlannedTSS: !exactProviderLoads,
      timezone,
      exactProviderLoads
    })
    const current = days.find((day) => day.date.getTime() === summary.day?.getTime())
    if (current) {
      Object.assign(current, { ctl: summary.ctl, atl: summary.atl, tsb: summary.tsb })
    }
  }

  // An athlete without any load has no chart, not a flat line.
  if (days.every((day) => day.ctl === 0 && day.atl === 0)) return []

  const matches = (day: (typeof days)[number]) =>
    (!options.days || options.days.has(day.date.toISOString().slice(0, 10))) &&
    (options.filters ?? []).every(({ field, operator, values }) => {
      const value = day[field as LoadField]
      if (operator === 'gt') return value > values[0]!
      if (operator === 'lt') return value < values[0]!
      return values.includes(value)
    })

  const buckets = new Map<number, typeof days>()
  for (const day of days.filter(matches)) {
    const key = bucketOf(day.date, options.grouping).getTime()
    buckets.set(key, [...(buckets.get(key) || []), day])
  }

  return Array.from(buckets, ([key, entries]) => ({
    bucket: new Date(key),
    ...Object.fromEntries(
      options.metrics.map((metric, index) => {
        const values = entries.map((entry) => entry[metric.field as LoadField])
        const sum = values.reduce((total, value) => total + value, 0)
        const value =
          metric.aggregation === 'sum'
            ? sum
            : metric.aggregation === 'max'
              ? Math.max(...values)
              : metric.aggregation === 'min'
                ? Math.min(...values)
                : sum / values.length
        return [`metric_${index}`, value]
      })
    )
  }))
}
