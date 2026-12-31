import { averagedDays } from '../../../shared/training-load'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { getUserTimezone, getUserLocalDate } from '../../utils/date'
import type { PMCMetrics } from '../../utils/training-stress'
import {
  addDays,
  calculatePMCForDateRange,
  getInitialPMCValues,
  getCurrentFitnessSummary,
  getFormStatus,
  LOAD_HISTORY_DAYS,
  loadRowsForRange
} from '../../utils/training-stress'
import { findFirstLoadDay } from '../../utils/analytics/pmc-series'
import { periodOpeningLoads, usesExactProviderLoads } from '../../utils/period-loads'

const DEFAULT_DAYS = 90
/**
 * The Fitness "All Time" period; larger values are clamped (CW-1010). A longer history is shown
 * from its first day.
 */
const MAX_DAYS = 3650

function parseDays(value: unknown): number | 'YTD' {
  if (value === undefined) return DEFAULT_DAYS
  if (value === 'YTD') return value
  if (typeof value !== 'string' || !/^\d+$/.test(value) || Number(value) === 0) {
    throw createError({ statusCode: 400, message: 'days must be a positive integer or YTD' })
  }
  return Math.min(Number(value), MAX_DAYS)
}

defineRouteMeta({
  openAPI: {
    tags: ['Performance'],
    summary: 'Get Performance Management Chart (PMC)',
    description: 'Returns fitness (CTL), fatigue (ATL), and form (TSB) metrics over time.',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        schema: { type: ['integer', 'string'], default: 90 },
        description:
          'Positive number of days, or YTD. 3650 or more means all time: at least 3650 days, and further back to the first record. Defaults to 90.'
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                data: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      date: { type: 'string', format: 'date-time' },
                      ctl: { type: 'number' },
                      atl: { type: 'number' },
                      tsb: { type: 'number' },
                      tss: { type: 'number' },
                      workoutCount: {
                        type: 'integer',
                        description:
                          'Workouts that tss covers: those with TRIMP alone or without any load are left out.'
                      }
                    }
                  }
                },
                summary: {
                  type: 'object',
                  properties: {
                    currentCTL: { type: 'number' },
                    currentATL: { type: 'number' },
                    currentTSB: { type: 'number' },
                    startCTL: { type: 'number', description: 'CTL before the first day of data.' },
                    startATL: { type: 'number', description: 'ATL before the first day of data.' },
                    weeklyTSS: { type: 'number', description: 'TSS of the last seven days.' },
                    avgWeeklyTSS: {
                      type: 'number',
                      description:
                        'TSS per week of the period, counted from the first record for a shorter history, over at least seven days.'
                    },
                    formStatus: { type: 'string' },
                    formColor: { type: 'string' },
                    formDescription: { type: 'string' },
                    lastUpdated: { type: 'string', format: 'date-time' }
                  }
                }
              }
            }
          }
        }
      },
      400: { description: 'Invalid days' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['performance:read'])

  const query = getQuery(event)
  const days = parseDays(query.days)
  const userId = user.id
  const requestedDisplayMode =
    query.displayMode === 'intervals' || query.displayMode === 'adjusted'
      ? (query.displayMode as 'intervals' | 'adjusted')
      : null

  const [timezone, settingsUser] = await Promise.all([
    (user as any).timezone
      ? Promise.resolve((user as any).timezone as string)
      : getUserTimezone(userId),
    requestedDisplayMode || (user as any).dashboardSettings !== undefined
      ? Promise.resolve({ dashboardSettings: (user as any).dashboardSettings })
      : prisma.user.findUnique({
          where: { id: userId },
          select: { dashboardSettings: true }
        })
  ])
  const savedDisplayMode = usesExactProviderLoads(settingsUser?.dashboardSettings)
    ? 'intervals'
    : 'adjusted'
  const displayMode = requestedDisplayMode || savedDisplayMode

  // This mode promises the values of Intervals.icu, so ours must not correct them.
  const exactProviderLoads = displayMode === 'intervals'

  const firstRecord = await findFirstLoadDay(userId, timezone)
  let startDate = getUserLocalDate(timezone)
  if (days === 'YTD') {
    // January 1 of the athlete's year, as a calendar day.
    startDate = new Date(Date.UTC(startDate.getUTCFullYear(), 0, 1))
  } else {
    // Start date is relative to TODAY, regardless of extended end date (to keep window consistent)
    startDate.setUTCDate(startDate.getUTCDate() - (days - 1))
    if (days === MAX_DAYS && firstRecord && firstRecord < startDate) startDate = firstRecord
  }
  startDate.setUTCHours(0, 0, 0, 0) // Start from beginning of the start day (UTC)

  // The last seven days are counted even when the chart starts later, as after January 1.
  const weekStart = addDays(getUserLocalDate(timezone), -6)
  const firstDay = startDate < weekStart ? startDate : weekStart

  const preloadedRows = !exactProviderLoads
    ? await loadRowsForRange(userId, addDays(firstDay, -LOAD_HISTORY_DAYS), prisma)
    : undefined

  // Get current fitness summary and initial CTL/ATL in parallel using the shared rows
  const [summary, initialValues] = await Promise.all([
    getCurrentFitnessSummary(userId, undefined, {
      adjustForTodayUncompletedPlannedTSS: displayMode === 'adjusted',
      timezone,
      exactProviderLoads,
      ...(preloadedRows ? { rows: preloadedRows } : {})
    }),
    getInitialPMCValues(userId, firstDay, undefined, {
      exactProviderLoads,
      timezone,
      ...(preloadedRows ? { rows: preloadedRows } : {})
    })
  ])

  // Default end date is today (User Local Time @ UTC Midnight)
  const endDate = getUserLocalDate(timezone)

  // Ensure we include the full end date by setting to end of day in UTC (since dates are UTC aligned)
  endDate.setUTCHours(23, 59, 59, 999)

  // Calculate PMC for date range
  const allDays = await calculatePMCForDateRange(
    firstDay,
    endDate,
    userId,
    initialValues.ctl,
    initialValues.atl,
    undefined,
    { timezone, exactProviderLoads, ...(preloadedRows ? { rows: preloadedRows } : {}) }
  )

  // CTL and ATL follow every load, but what is labelled TSS leaves out TRIMP.
  const tssOf = (day: PMCMetrics) => day.tss - (day.trimpLoad ?? 0)
  const tssWorkoutsOf = (day: PMCMetrics) =>
    (day.workoutCount ?? 0) - (day.trimpWorkoutCount ?? 0) - (day.unmeasuredWorkoutCount ?? 0)
  const weeklyTSS = allDays.slice(-7).reduce((sum, m) => sum + tssOf(m), 0)
  const metrics = allDays.filter((m) => m.date >= startDate)
  // Before the summary changes a day of `metrics` below.
  const before = periodOpeningLoads(
    allDays.findLast((m) => m.date < startDate) ?? initialValues,
    metrics
  )

  // In adjusted mode the summary leaves out what is still planned for today, and so must the chart.
  const summaryDay = metrics.find((m) => m.date.getTime() === summary.day?.getTime())
  if (summaryDay) {
    Object.assign(summaryDay, { ctl: summary.ctl, atl: summary.atl, tsb: summary.tsb })
  }

  // Calculate average TSS (per workout in the period)
  const totalTSS = metrics.reduce((sum, m) => sum + tssOf(m), 0)
  const workoutCount = metrics.reduce((sum, m) => sum + tssWorkoutsOf(m), 0)
  const avgTSS = workoutCount > 0 ? totalTSS / workoutCount : 0

  const weeks = averagedDays(firstRecord, endDate, metrics.length) / 7
  const avgWeeklyTSS = weeks > 0 ? totalTSS / weeks : 0

  // Format data for chart
  const data = metrics.map((m: PMCMetrics) => ({
    date: m.date.toISOString(),
    ctl: m.ctl,
    atl: m.atl,
    tsb: m.tsb,
    tss: tssOf(m),
    workoutCount: tssWorkoutsOf(m)
  }))

  return {
    data,
    summary: {
      currentCTL: summary.ctl,
      currentATL: summary.atl,
      currentTSB: summary.tsb,
      startCTL: before.ctl,
      startATL: before.atl,
      avgTSS,
      weeklyTSS,
      avgWeeklyTSS,
      displayMode,
      formStatus: summary.formStatus.status,
      formColor: summary.formStatus.color,
      formDescription: summary.formStatus.description,
      lastUpdated: summary.lastUpdated
    }
  }
})
