import { calendarDaysBetween } from '../../../shared/event-dates'
import { defineEventHandler, getQuery, createError } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import {
  formatDateUTC,
  getEndOfDayUTC,
  getStartOfDaysAgoUTC,
  getStartOfLocalDateUTC,
  getStartOfYearUTC,
  getTimestampDateKey,
  getUserLocalDate,
  getUserTimezone
} from '../../utils/date'
import { parseTagQueryParam } from '../../utils/workout-tags'
import { findWorkoutFtp, usesGeneralFtp } from '../../utils/workout-ftp'
import {
  getBestPowersByWorkout,
  POWER_CURVE_DURATIONS
} from '../../utils/analytics/workout-best-powers'
import { shiftCalendarMonth } from '../../../shared/calendar-month'
import { sportTypeFilter } from '../../../shared/sport-family'

const IDX_20M = POWER_CURVE_DURATIONS.indexOf(1200)
const IDX_30M = POWER_CURVE_DURATIONS.indexOf(1800)
const IDX_60M = POWER_CURVE_DURATIONS.indexOf(3600)

const FTP_FRESHNESS_THRESHOLDS = {
  fresh: 30,
  aging: 90
}

const FTP_VALIDATION_PCT = 0.97

type FtpFreshnessState = 'fresh' | 'aging' | 'stale' | 'unknown'

function getFreshnessState(daysSince: number | null): FtpFreshnessState {
  if (daysSince === null) return 'unknown'
  if (daysSince <= FTP_FRESHNESS_THRESHOLDS.fresh) return 'fresh'
  if (daysSince <= FTP_FRESHNESS_THRESHOLDS.aging) return 'aging'
  return 'stale'
}

function getMonthLabel(monthKey: string): string {
  return new Date(`${monthKey}-01T00:00:00Z`).toLocaleString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC'
  })
}

defineRouteMeta({
  openAPI: {
    tags: ['Performance'],
    summary: 'Get FTP evolution',
    description: 'Returns the history of Functional Threshold Power changes.',
    inputSchema: [
      {
        name: 'months',
        in: 'query',
        schema: { type: ['integer', 'string'], default: 12 }
      },
      {
        name: 'days',
        in: 'query',
        description: 'Last days to cover, today included. Takes the place of months.',
        schema: { type: 'integer' }
      },
      {
        name: 'sport',
        in: 'query',
        schema: { type: 'string' }
      },
      {
        name: 'tags',
        in: 'query',
        schema: { type: 'string' }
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
                      day: { type: 'string', format: 'date' },
                      monthKey: { type: 'string' },
                      month: { type: 'string' },
                      ftp: { type: 'integer' },
                      title: { type: 'string' }
                    }
                  }
                },
                summary: {
                  type: 'object',
                  properties: {
                    currentFTP: { type: 'integer', nullable: true },
                    startingFTP: { type: 'integer', nullable: true },
                    peakFTP: { type: 'integer', nullable: true },
                    floorFTP: { type: 'integer', nullable: true },
                    improvement: { type: 'number', nullable: true },
                    dataPoints: { type: 'integer' }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['performance:read'])

  const query = getQuery(event)
  const userId = user.id
  const sport = query.sport === 'all' ? undefined : (query.sport as string)
  const includeEstimates = query.includeEstimates !== 'false' && query.includeEstimates !== '0'
  const tags = parseTagQueryParam(query.tags)
  const timezone = (user as any).timezone || (await getUserTimezone(userId))
  const getDayKey = (date: Date) => getTimestampDateKey(date, timezone)
  const getMonthKey = (date: Date) => getDayKey(date).slice(0, 7)

  // Calculate date range
  const endDate = new Date()
  const today = getDayKey(endDate)
  const getDaysSince = (date: Date | null) =>
    date ? Math.max(0, calendarDaysBetween(getDayKey(date), today)) : null
  let startDate: Date

  const days = parseInt(query.days as string)

  if (days > 0) {
    startDate = getStartOfDaysAgoUTC(timezone, days - 1)
  } else if (query.months === 'YTD') {
    startDate = getStartOfYearUTC(timezone)
  } else if (query.months === '3650' || query.months === 'ALL') {
    startDate = new Date(0)
  } else {
    const months = query.months === '730' ? 120 : parseInt(query.months as string) || 12
    const first = shiftCalendarMonth(getUserLocalDate(timezone, endDate), -months)
    startDate = getStartOfLocalDateUTC(timezone, formatDateUTC(first))
  }

  const ftpValidationLookbackStart = new Date(endDate)
  ftpValidationLookbackStart.setDate(ftpValidationLookbackStart.getDate() - 365)

  // Single lean query covering both the requested evolution range and the 365-day freshness window.
  const unionStartDate =
    includeEstimates && ftpValidationLookbackStart < startDate
      ? ftpValidationLookbackStart
      : startDate

  const foundWorkouts = (await workoutRepository.getForUser(user.id, {
    startDate: unionStartDate,
    // A workout entered without a time sits at noon of its day, also before noon.
    endDate: getEndOfDayUTC(timezone, endDate),
    tags,
    includeDuplicates: false,
    where: sportTypeFilter(sport),
    select: {
      id: true,
      date: true,
      title: true,
      type: true,
      ftp: true,
      source: true,
      durationSec: true,
      elapsedTimeSec: true,
      normalizedPower: true,
      averageWatts: true
    },
    orderBy: {
      date: 'asc'
    }
  })) as any[]
  // The chart shows the FTP for cycling. Runs with power have a threshold of their own.
  const unionWorkouts = sport
    ? foundWorkouts
    : foundWorkouts.filter((workout) => usesGeneralFtp(workout.type))

  const periodWorkouts = unionWorkouts.filter((workout) => new Date(workout.date) >= startDate)

  // A sport other than cycling has its own threshold or none. Only Intervals.icu stores that one
  // with the workout; elsewhere it can be the cycling FTP of an earlier calculation.
  const ofGeneralFtp = !sport || usesGeneralFtp(sport)
  const profileFtp = ofGeneralFtp
    ? (user.ftp ?? null)
    : await findWorkoutFtp(userId, { type: sport, date: endDate, source: '', ftp: null })

  // Reconstruct history
  // We combine current FTP (most authoritative for "now") with historical snapshots

  const ftpByMonth = new Map<string, { date: Date; ftp: number; title: string }>()

  // Changes of the general FTP keep the day they were made on. Detected values are only proposals.
  const changeLog = ofGeneralFtp
    ? await prisma.metricHistory.findMany({
        where: {
          userId,
          type: 'FTP',
          source: 'MANUAL',
          value: { gt: 0 },
          date: { gte: startDate, lte: endDate }
        },
        select: { value: true, date: true }
      })
    : []

  const snapshots: { date: Date; ftp: number; title: string }[] = [
    ...periodWorkouts
      .filter((workout) => workout.ftp && (ofGeneralFtp || workout.source === 'intervals'))
      .map((workout) => ({
        date: new Date(workout.date),
        ftp: workout.ftp as number,
        title: workout.title as string
      })),
    ...changeLog.map(({ value, date }) => ({ date, ftp: Math.round(value), title: 'FTP Change' }))
  ].sort((a, b) => a.date.getTime() - b.date.getTime())

  // 1. Process historical data points
  // Keep the most recent FTP value for each month
  snapshots.forEach((snapshot) => ftpByMonth.set(getMonthKey(snapshot.date), snapshot))

  // 2. Add "Current" state if not covered by recent workout
  // This handles the case where user manually updated FTP in settings but hasn't done a workout yet with it
  if (profileFtp) {
    const currentMonthKey = getMonthKey(new Date())
    const existing = ftpByMonth.get(currentMonthKey)

    // If the latest workout FTP is different from User Profile FTP, it means the profile was likely updated manually
    // So we treat the User Profile FTP as the latest data point
    if (!existing || existing.ftp !== profileFtp) {
      ftpByMonth.set(currentMonthKey, {
        date: new Date(),
        ftp: profileFtp,
        title: 'Current Setting'
      })
    }
  }

  const toPoint = (item: { date: Date; ftp: number; title: string }) => {
    const monthKey = getMonthKey(item.date)
    return {
      date: item.date,
      day: getDayKey(item.date),
      monthKey,
      month: getMonthLabel(monthKey),
      ftp: item.ftp,
      title: item.title
    }
  }

  // Convert to array and sort by date
  const ftpData = Array.from(ftpByMonth.values())
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map(toPoint)

  // The series also holds the day of each change: a value kept per month alone would put a change
  // at the end of its month, and W/kg of the days before it would use the old FTP. The statistics
  // stay monthly.
  const monthlyTimes = new Set(ftpData.map((point) => point.date.getTime()))
  let previousFtp: number | null = null
  const changes = snapshots.flatMap((snapshot) => {
    const changed = snapshot.ftp !== previousFtp
    previousFtp = snapshot.ftp
    if (!changed || monthlyTimes.has(snapshot.date.getTime())) return []
    return [toPoint(snapshot)]
  })
  const series = [...ftpData, ...changes].sort((a, b) => a.date.getTime() - b.date.getTime())

  // Calculate statistics
  // Only the profile says what the FTP is now: a cleared one stays unset, whatever past rides have
  const currentFTP = profileFtp || null

  // The statistics use every recorded value; one per month is only for the chart.
  const recorded: { date: Date; ftp: number }[] = [
    ...snapshots,
    ...(profileFtp ? [{ date: endDate, ftp: profileFtp }] : [])
  ]
  const recordedValues = recorded.map((entry) => entry.ftp)
  // Today's setting alone says nothing about the past, so there is nothing to compare it with.
  const startingFTP = snapshots.length > 0 ? recordedValues[0]! : null
  const peakFTP = recordedValues.length > 0 ? Math.max(...recordedValues) : null
  const floorFTP = recordedValues.length > 0 ? Math.min(...recordedValues) : null

  const improvement =
    startingFTP && currentFTP ? ((currentFTP - startingFTP) / startingFTP) * 100 : null

  // Only fetch power streams for workouts that participate in estimation or freshness and could
  // plausibly contain a 20-minute sustained effort.
  const powerCandidateWorkouts = includeEstimates
    ? unionWorkouts.filter((workout) => {
        const workoutDate = new Date(workout.date)
        const inPeriod = workoutDate >= startDate
        const inValidation = Boolean(currentFTP) && workoutDate >= ftpValidationLookbackStart
        if (!inPeriod && !inValidation) return false
        const durationSec = workout.durationSec || 0
        const elapsedTimeSec = workout.elapsedTimeSec || 0
        return durationSec === 0 || durationSec >= 1200 || elapsedTimeSec >= 1200
      })
    : []

  const bestPowersByWorkout =
    powerCandidateWorkouts.length > 0
      ? await getBestPowersByWorkout(
          user.id,
          powerCandidateWorkouts.map((workout) => workout.id)
        )
      : new Map<string, number[]>()

  const estimatedByMonth = new Map<
    string,
    { date: Date; estimatedFtp: number; sourceWorkoutCount: number }
  >()
  let lastValidatingEffortDate: Date | null = null
  const validationThreshold = currentFTP ? currentFTP * FTP_VALIDATION_PCT : null

  powerCandidateWorkouts.forEach((workout) => {
    const bests = bestPowersByWorkout.get(workout.id)
    const durationSec = workout.durationSec || 0
    // Without streams, or with streams shorter than the duration, the average power is all that is certain to have been held: the normalized
    // power of a ride with surges is far above any steady effort of its length.
    const averageOver = (seconds: number) =>
      durationSec >= seconds ? workout.averageWatts || 0 : 0

    const best20m = bests?.[IDX_20M] || averageOver(1200)
    const best30m = bests?.[IDX_30M] || averageOver(1800)
    const best60m = bests?.[IDX_60M] || averageOver(3600)

    if (best20m <= 0 && best30m <= 0 && best60m <= 0) return

    const ftpEquivalent = Math.max(best20m * 0.95, best30m * 0.93, best60m)
    const workoutDate = new Date(workout.date)

    if (workoutDate >= startDate) {
      const estimatedFtp = Math.round(ftpEquivalent)
      const monthKey = getMonthKey(workoutDate)
      const existing = estimatedByMonth.get(monthKey)

      if (!existing) {
        estimatedByMonth.set(monthKey, {
          date: workoutDate,
          estimatedFtp,
          sourceWorkoutCount: 1
        })
      } else {
        estimatedByMonth.set(monthKey, {
          date: workoutDate > existing.date ? workoutDate : existing.date,
          estimatedFtp: Math.max(existing.estimatedFtp, estimatedFtp),
          sourceWorkoutCount: existing.sourceWorkoutCount + 1
        })
      }
    }

    if (
      validationThreshold !== null &&
      workoutDate >= ftpValidationLookbackStart &&
      ftpEquivalent >= validationThreshold
    ) {
      if (!lastValidatingEffortDate || workoutDate > lastValidatingEffortDate) {
        lastValidatingEffortDate = workoutDate
      }
    }
  })

  const estimatedData = Array.from(estimatedByMonth.entries())
    .sort(([, a], [, b]) => a.date.getTime() - b.date.getTime())
    .map(([monthKey, item]) => ({
      date: item.date,
      monthKey,
      month: getMonthLabel(monthKey),
      estimatedFtp: item.estimatedFtp,
      sourceWorkoutCount: item.sourceWorkoutCount
    }))

  const uniqueConfiguredValues = new Set(recordedValues).size
  const isConfiguredFlat = uniqueConfiguredValues <= 1 && ftpData.length > 1
  const lastConfiguredChangeDate =
    recorded.findLast((entry, index) => index > 0 && recorded[index - 1]!.ftp !== entry.ftp)
      ?.date ??
    recorded[0]?.date ??
    null
  const daysSinceConfiguredChange = getDaysSince(lastConfiguredChangeDate)

  // Freshness context: look for efforts that can validate current FTP
  let ftpFreshness: {
    state: FtpFreshnessState
    daysSinceValidation: number | null
    lastValidatingEffortDate: Date | null
    message: string
    thresholdsDays: { fresh: number; aging: number }
    validationPct: number
  } = {
    state: 'unknown',
    daysSinceValidation: null,
    lastValidatingEffortDate: null,
    message: 'No power validation data available.',
    thresholdsDays: FTP_FRESHNESS_THRESHOLDS,
    validationPct: FTP_VALIDATION_PCT
  }

  if (currentFTP) {
    const daysSinceValidation = getDaysSince(lastValidatingEffortDate)
    const state = getFreshnessState(daysSinceValidation)

    let message = 'FTP estimate appears current based on recent sustained efforts.'
    if (state === 'aging') {
      message = 'FTP estimate is aging; consider a validating threshold effort soon.'
    } else if (state === 'stale') {
      message = 'FTP estimate may be stale (no validating effort in >90 days).'
    } else if (state === 'unknown') {
      message = 'No sustained power efforts found to validate FTP.'
    }

    ftpFreshness = {
      state,
      daysSinceValidation,
      lastValidatingEffortDate,
      message,
      thresholdsDays: FTP_FRESHNESS_THRESHOLDS,
      validationPct: FTP_VALIDATION_PCT
    }
  }

  return {
    data: series,
    estimatedData,
    summary: {
      currentFTP,
      startingFTP,
      peakFTP,
      floorFTP,
      improvement: improvement === null ? null : Math.round(improvement * 10) / 10,
      dataPoints: ftpData.length
    },
    context: {
      isConfiguredFlat,
      uniqueConfiguredValues,
      lastConfiguredChangeDate,
      daysSinceConfiguredChange,
      estimatedDataPoints: estimatedData.length
    },
    freshness: ftpFreshness
  }
})
