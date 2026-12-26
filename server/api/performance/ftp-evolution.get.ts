import { defineEventHandler, getQuery, createError } from 'h3'
import { requireAuth } from '../../utils/auth-guard'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { getUserTimezone, getStartOfYearUTC } from '../../utils/date'
import { parseTagQueryParam } from '../../utils/workout-tags'
import { usesGeneralFtp } from '../../utils/workout-ftp'
import {
  getBestPowersByWorkout,
  POWER_CURVE_DURATIONS
} from '../../utils/analytics/workout-best-powers'

const IDX_20M = POWER_CURVE_DURATIONS.indexOf(1200)
const IDX_30M = POWER_CURVE_DURATIONS.indexOf(1800)
const IDX_60M = POWER_CURVE_DURATIONS.indexOf(3600)

const FTP_FRESHNESS_THRESHOLDS = {
  fresh: 30,
  aging: 90
}

const FTP_VALIDATION_PCT = 0.97

type FtpFreshnessState = 'fresh' | 'aging' | 'stale' | 'unknown'

function buildSportTypeWhere(sport?: string) {
  if (!sport) return undefined

  const cyclingTypes = ['Ride', 'VirtualRide', 'MountainBikeRide', 'GravelRide', 'EBikeRide']
  const runningTypes = ['Run', 'VirtualRun', 'TrailRun']

  if (cyclingTypes.includes(sport)) {
    return { in: cyclingTypes }
  }

  if (runningTypes.includes(sport)) {
    return { in: runningTypes }
  }

  return sport
}

function getDaysSince(date: Date | null, now: Date): number | null {
  if (!date) return null
  const msInDay = 24 * 60 * 60 * 1000
  return Math.floor((now.getTime() - date.getTime()) / msInDay)
}

function getFreshnessState(daysSince: number | null): FtpFreshnessState {
  if (daysSince === null) return 'unknown'
  if (daysSince <= FTP_FRESHNESS_THRESHOLDS.fresh) return 'fresh'
  if (daysSince <= FTP_FRESHNESS_THRESHOLDS.aging) return 'aging'
  return 'stale'
}

function getMonthKey(date: Date): string {
  return date.toISOString().slice(0, 7)
}

function getMonthLabel(date: Date): string {
  return date.toLocaleString('en-US', { month: 'short', year: 'numeric' })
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
  const sportTypeWhere = buildSportTypeWhere(sport)

  // Calculate date range
  const endDate = new Date()
  let startDate = new Date()

  if (query.months === 'YTD') {
    const timezone = await getUserTimezone(userId)
    startDate = getStartOfYearUTC(timezone)
  } else if (query.months === '3650' || query.months === '730' || query.months === 'ALL') {
    startDate.setFullYear(startDate.getFullYear() - 10)
  } else {
    const months = parseInt(query.months as string) || 12
    startDate.setMonth(startDate.getMonth() - months)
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
    endDate,
    tags,
    includeDuplicates: false,
    where: sport ? { type: sportTypeWhere } : undefined,
    select: {
      id: true,
      date: true,
      title: true,
      type: true,
      ftp: true,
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

  // Reconstruct history
  // We combine current FTP (most authoritative for "now") with historical snapshots

  const ftpByMonth = new Map<string, { date: Date; ftp: number; title: string }>()

  // 1. Process historical data points
  periodWorkouts.forEach((workout) => {
    if (!workout.ftp) return

    const monthKey = new Date(workout.date).toISOString().slice(0, 7) // YYYY-MM
    const existing = ftpByMonth.get(monthKey)

    // Keep the most recent FTP value for each month
    if (!existing || new Date(workout.date) > existing.date) {
      ftpByMonth.set(monthKey, {
        date: new Date(workout.date),
        ftp: workout.ftp,
        title: workout.title
      })
    }
  })

  // 2. Add "Current" state if not covered by recent workout
  // This handles the case where user manually updated FTP in settings but hasn't done a workout yet with it
  if (user.ftp) {
    const currentMonthKey = new Date().toISOString().slice(0, 7)
    const existing = ftpByMonth.get(currentMonthKey)

    // If the latest workout FTP is different from User Profile FTP, it means the profile was likely updated manually
    // So we treat the User Profile FTP as the latest data point
    if (!existing || existing.ftp !== user.ftp) {
      ftpByMonth.set(currentMonthKey, {
        date: new Date(),
        ftp: user.ftp,
        title: 'Current Setting'
      })
    }
  }

  // Convert to array and sort by date
  const ftpData = Array.from(ftpByMonth.values())
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((item) => ({
      date: item.date,
      month: getMonthLabel(item.date),
      ftp: item.ftp,
      title: item.title
    }))

  // Calculate statistics
  // Current FTP is always the profile FTP (source of truth for "Now")
  const lastFtpEntry = ftpData.length > 0 ? ftpData[ftpData.length - 1] : null
  const currentFTP = user.ftp || (lastFtpEntry ? lastFtpEntry.ftp : null)

  // Starting FTP is the first data point in the period
  const firstFtpEntry = ftpData.length > 0 ? ftpData[0] : null
  const startingFTP = firstFtpEntry ? firstFtpEntry.ftp : null

  // Peak is max over the period
  const peakFTP = ftpData.length > 0 ? Math.max(...ftpData.map((d) => d.ftp)) : null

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
    const fallbackPower = workout.normalizedPower || workout.averageWatts || 0
    const durationSec = workout.durationSec || 0

    const stream20m = bests?.[IDX_20M] ?? 0
    const stream30m = bests?.[IDX_30M] ?? 0
    const stream60m = bests?.[IDX_60M] ?? 0

    const best20m = Math.max(stream20m, durationSec >= 1200 ? fallbackPower : 0)
    const best30m = Math.max(stream30m, durationSec >= 1800 ? fallbackPower : 0)
    const best60m = Math.max(stream60m, durationSec >= 3600 ? fallbackPower : 0)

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

  const estimatedData = Array.from(estimatedByMonth.values())
    .sort((a, b) => a.date.getTime() - b.date.getTime())
    .map((item) => ({
      date: item.date,
      month: getMonthLabel(item.date),
      estimatedFtp: item.estimatedFtp,
      sourceWorkoutCount: item.sourceWorkoutCount
    }))

  const configuredValues = ftpData.map((d) => d.ftp)
  const uniqueConfiguredValues = [...new Set(configuredValues)]
  const isConfiguredFlat = uniqueConfiguredValues.length <= 1 && ftpData.length > 1
  const lastConfiguredChangeDate =
    ftpData.length > 0
      ? ftpData.reduce((lastChange, point, index) => {
          if (index === 0) return point.date
          const prev = ftpData[index - 1]
          return prev && prev.ftp !== point.ftp ? point.date : lastChange
        }, ftpData[0]?.date || new Date())
      : null
  const daysSinceConfiguredChange = getDaysSince(lastConfiguredChangeDate, endDate)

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
    const daysSinceValidation = getDaysSince(lastValidatingEffortDate, endDate)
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
    data: ftpData,
    estimatedData,
    summary: {
      currentFTP,
      startingFTP,
      peakFTP,
      improvement: improvement ? Math.round(improvement * 10) / 10 : null,
      dataPoints: ftpData.length
    },
    context: {
      isConfiguredFlat,
      uniqueConfiguredValues: uniqueConfiguredValues.length,
      lastConfiguredChangeDate,
      daysSinceConfiguredChange,
      estimatedDataPoints: estimatedData.length
    },
    freshness: ftpFreshness
  }
})
