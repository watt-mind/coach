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

const DEFAULT_DAYS = 90
/** Covers the Fitness "All Time" period; larger values are clamped (CW-1010). */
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
          'Positive number of days (values above 3650 are clamped to 3650), or YTD. Defaults to 90.'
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
                      tss: { type: 'number' }
                    }
                  }
                },
                summary: {
                  type: 'object',
                  properties: {
                    currentCTL: { type: 'number' },
                    currentATL: { type: 'number' },
                    currentTSB: { type: 'number' },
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
  const savedDisplayMode =
    (settingsUser?.dashboardSettings as any)?.trainingLoad?.displayMode === 'intervals'
      ? 'intervals'
      : 'adjusted'
  const displayMode = requestedDisplayMode || savedDisplayMode

  // This mode promises the values of Intervals.icu, so ours must not correct them.
  const exactProviderLoads = displayMode === 'intervals'

  let startDate = getUserLocalDate(timezone)
  if (days === 'YTD') {
    // January 1 of the athlete's year, as a calendar day.
    startDate = new Date(Date.UTC(startDate.getUTCFullYear(), 0, 1))
  } else {
    // Start date is relative to TODAY, regardless of extended end date (to keep window consistent)
    startDate.setUTCDate(startDate.getUTCDate() - (days - 1))
  }
  startDate.setUTCHours(0, 0, 0, 0) // Start from beginning of the start day (UTC)

  const preloadedRows = !exactProviderLoads
    ? await loadRowsForRange(userId, addDays(startDate, -LOAD_HISTORY_DAYS), prisma)
    : undefined

  // Get current fitness summary and initial CTL/ATL in parallel using the shared rows
  const [summary, initialValues] = await Promise.all([
    getCurrentFitnessSummary(userId, undefined, {
      adjustForTodayUncompletedPlannedTSS: displayMode === 'adjusted',
      timezone,
      exactProviderLoads,
      ...(preloadedRows ? { rows: preloadedRows } : {})
    }),
    getInitialPMCValues(userId, startDate, undefined, {
      exactProviderLoads,
      timezone,
      ...(preloadedRows ? { rows: preloadedRows } : {})
    })
  ])

  // Default end date is today (User Local Time @ UTC Midnight)
  let endDate = getUserLocalDate(timezone)

  // If we have data from "tomorrow" (timezone diff), extend the chart to include it
  // But cap it at 48 hours to prevent showing far future dates
  if (summary.day && summary.day > endDate) {
    const lastUpdate = new Date(summary.day)
    const maxDate = getUserLocalDate(timezone)
    maxDate.setUTCDate(maxDate.getUTCDate() + 2) // Max 2 days ahead

    if (lastUpdate < maxDate) {
      endDate = lastUpdate
    }
  }

  // Ensure we include the full end date by setting to end of day in UTC (since dates are UTC aligned)
  endDate.setUTCHours(23, 59, 59, 999)

  // Calculate PMC for date range
  const metrics = await calculatePMCForDateRange(
    startDate,
    endDate,
    userId,
    initialValues.ctl,
    initialValues.atl,
    undefined,
    { timezone, exactProviderLoads, ...(preloadedRows ? { rows: preloadedRows } : {}) }
  )

  // In adjusted mode the summary leaves out what is still planned for today, and so must the chart.
  const summaryDay = metrics.find((m) => m.date.getTime() === summary.day?.getTime())
  if (summaryDay) {
    Object.assign(summaryDay, { ctl: summary.ctl, atl: summary.atl, tsb: summary.tsb })
  }

  // Calculate average TSS (per workout in the period)
  const totalTSS = metrics.reduce((sum, m) => sum + m.tss, 0)
  const workoutCount = metrics.reduce((sum, m) => sum + (m.workoutCount ?? 0), 0)
  const avgTSS = workoutCount > 0 ? totalTSS / workoutCount : 0

  // Format data for chart
  const data = metrics.map((m: PMCMetrics) => ({
    date: m.date.toISOString(),
    ctl: m.ctl,
    atl: m.atl,
    tsb: m.tsb,
    tss: m.tss
  }))

  return {
    data,
    summary: {
      currentCTL: summary.ctl,
      currentATL: summary.atl,
      currentTSB: summary.tsb,
      avgTSS,
      displayMode,
      formStatus: summary.formStatus.status,
      formColor: summary.formStatus.color,
      formDescription: summary.formStatus.description,
      lastUpdated: summary.lastUpdated
    }
  }
})
