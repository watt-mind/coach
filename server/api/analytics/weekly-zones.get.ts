import { usesGeneralFtp } from '../../../shared/workout-support-matrix'
import { hasOwnFtp } from '../../utils/workout-ftp'
import { measuredPower } from '../../../shared/power-gaps'
import { defineEventHandler, getQuery, createError } from 'h3'
import { prisma } from '../../utils/db'
import { userRepository } from '../../utils/repositories/userRepository'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../../utils/repositories/workoutStreamRepository'
import { sportSettingsRepository } from '../../utils/repositories/sportSettingsRepository'
import {
  calculateZoneSeconds,
  hasReadings,
  isValidHeartRate,
  storedPowerZoneTimes
} from '../../../shared/zone-times'
import { resolveDisplayZones } from '../../utils/analytics/display-zones'
import { sampleCoverageSeconds } from '../../utils/interval-detection'
import { getServerSession } from '../../utils/session'
import {
  getUserTimezone,
  getStartOfYearUTC,
  getUserLocalDate,
  getStartOfLocalDateUTC,
  getEndOfDayUTC
} from '../../utils/date'
import { parseTagQueryParam } from '../../utils/workout-tags'
import { findSportProfile, sportTypeFilter } from '../../../shared/sport-family'

defineRouteMeta({
  openAPI: {
    tags: ['Analytics'],
    summary: 'Get weekly zone distribution',
    description: 'Returns time spent in power and heart rate zones aggregated weekly.',
    inputSchema: [
      {
        name: 'weeks',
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
    ]
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }
  const userId = (session.user as any).id
  const timezone = await getUserTimezone(userId)

  const query = getQuery(event)
  const sport = query.sport === 'all' ? undefined : (query.sport as string)
  const tags = parseTagQueryParam(query.tags)
  const today = getUserLocalDate(timezone)
  const endDate = getEndOfDayUTC(timezone)
  const allTime = query.weeks === '3650'
  let startDate: Date

  if (allTime) startDate = endDate
  else if (query.weeks === 'YTD') {
    startDate = getStartOfYearUTC(timezone)
  } else {
    const numWeeks = parseInt(query.weeks as string) || 12
    const firstDay = new Date(today)
    // Today is one of the days, as in the other charts
    firstDay.setUTCDate(firstDay.getUTCDate() - (numWeeks * 7 - 1))
    startDate = getStartOfLocalDateUTC(timezone, firstDay.toISOString().slice(0, 10))
  }

  // 1. Fetch user, sport settings, and workouts in parallel.
  const [user, allSportSettings, workoutRecords] = await Promise.all([
    userRepository.getById(userId),
    sportSettingsRepository.getByUserId(userId),
    workoutRepository.getForUser(userId, {
      startDate: allTime ? undefined : startDate,
      endDate,
      tags,
      where: sportTypeFilter(sport),
      select: {
        id: true,
        date: true,
        ftp: true,
        type: true // Needed for sport matching
      }
    })
  ])
  if (!user) {
    throw createError({ statusCode: 404, message: 'User not found' })
  }

  // A stacked weekly chart needs every bucket to use the same boundaries. Using each
  // workout's profile while labeling with the default profile combines incomparable
  // zones (for example, running and cycling Z3) into the same bar segment.
  const displaySettings =
    findSportProfile(allSportSettings, sport) ?? (await sportSettingsRepository.getDefault(userId))
  const generalPower = usesGeneralFtp(sport)
  const { power, hr: hrZones } = resolveDisplayZones(
    displaySettings,
    generalPower ? user : { ...user, ftp: null }
  )
  const powerZones = generalPower || hasOwnFtp(displaySettings) ? power : []

  // 2. Initialize buckets
  const weeklyData = new Map<
    string,
    {
      weekStart: string
      powerZones: number[]
      hrZones: number[]
      totalDuration: number
    }
  >()

  // Pre-fill weeks to ensure gaps are shown. Buckets are athlete-local weeks.
  if (allTime) {
    if (!workoutRecords.length)
      return {
        weeks: [],
        zoneLabels: { power: powerZones.map((z) => z.name), hr: hrZones.map((z) => z.name) }
      }
    startDate = workoutRecords.reduce((first, w) => (w.date < first ? w.date : first), endDate)
  }
  const firstWeek = getWeekStart(getUserLocalDate(timezone, startDate))
  for (const d = firstWeek; d <= today; d.setUTCDate(d.getUTCDate() + 7)) {
    const key = d.toISOString().split('T')[0]
    if (key) {
      weeklyData.set(key, {
        weekStart: key,
        powerZones: new Array(powerZones.length).fill(0),
        hrZones: new Array(hrZones.length).fill(0),
        totalDuration: 0
      })
    }
  }

  // 3. Fetch only what is aggregated below (extrasMeta tells where the power meter was off),
  // avoiding velocity, lat/lng, and zone JSON blobs from the full baseline. In batches, as the
  // samples of thousands of activities do not fit in memory together.
  for (let start = 0; start < workoutRecords.length; start += STREAM_BATCH_SIZE) {
    const batch = workoutRecords.slice(start, start + STREAM_BATCH_SIZE)
    const streamsByWorkoutId = await workoutStreamRepository.findSeriesByWorkoutIds(
      batch.map((workout: any) => workout.id),
      ['time', 'watts', 'heartrate', 'extrasMeta', 'powerZoneTimes', 'hrZoneTimes'],
      { numericJson: true }
    )

    for (const workout of batch) {
      const streams = streamsByWorkoutId.get(workout.id) as any
      if (!streams) continue

      const weekStart = getWeekStart(getUserLocalDate(timezone, workout.date))
      const key = weekStart.toISOString().split('T')[0]
      if (!key) continue

      const bucket = weeklyData.get(key)
      if (!bucket) continue

      const time = (streams.time as number[]) || []
      const watts = measuredPower(streams)
      const hr = (streams.heartrate as number[]) || []

      const coverage = time.length ? sampleCoverageSeconds(time) : undefined
      const measuresPower = sport || usesGeneralFtp(workout.type)
      const powerSeconds = !measuresPower
        ? []
        : hasReadings(watts)
          ? calculateZoneSeconds(time, watts, powerZones, undefined, coverage)
          : storedZoneSeconds(
              storedPowerZoneTimes(watts, streams.powerZoneTimes),
              powerZones.length
            )
      const hrSeconds = hasReadings(hr)
        ? calculateZoneSeconds(time, hr, hrZones, isValidHeartRate, coverage)
        : storedZoneSeconds(streams.hrZoneTimes, hrZones.length)
      bucket.totalDuration += coverage
        ? coverage.reduce((sum, seconds) => sum + seconds, 0)
        : Math.max(watts.length, hr.length, sumOf(powerSeconds), sumOf(hrSeconds))
      powerSeconds.forEach((seconds, i) => (bucket.powerZones[i]! += seconds))
      hrSeconds.forEach((seconds, i) => (bucket.hrZones[i]! += seconds))
    }
  }

  // 4. Finalize results
  const weeks = Array.from(weeklyData.values()).sort((a, b) =>
    a.weekStart.localeCompare(b.weekStart)
  )
  const result = (allTime ? withoutLongGaps(weeks) : weeks).map((w) => ({
    ...w,
    // Not rounded: short times would vanish and shares would shift. Charts round their labels.
    powerZones: w.powerZones.map((s) => s / 3600),
    hrZones: w.hrZones.map((s) => s / 3600),
    totalDuration: Math.round((w.totalDuration / 3600) * 10) / 10
  }))

  return {
    weeks: result,
    zoneLabels: {
      power: powerZones.map((z: any) => z.name),
      hr: hrZones.map((z: any) => z.name)
    }
  }
})

const sumOf = (seconds: number[]) => seconds.reduce((sum, value) => sum + value, 0)

/** Imported times in zones. Those of another number of zones can't be told apart into these. */
function storedZoneSeconds(stored: unknown, zoneCount: number): number[] {
  if (!Array.isArray(stored) || stored.length !== zoneCount) return []
  return stored.map((seconds) => Number(seconds) || 0)
}

const STREAM_BATCH_SIZE = 100
const MAX_EMPTY_WEEKS = 104

/**
 * All time starts with the first recording and skips breaks of more than two years, so that one
 * badly dated import does not add decades of empty weeks.
 */
function withoutLongGaps<T extends { totalDuration: number }>(weeks: T[]) {
  const kept: T[] = []
  let empty: T[] = []
  for (const week of weeks) {
    if (week.totalDuration <= 0) {
      empty.push(week)
      continue
    }
    if (kept.length && empty.length <= MAX_EMPTY_WEEKS) kept.push(...empty)
    kept.push(week)
    empty = []
  }
  if (kept.length && empty.length <= MAX_EMPTY_WEEKS) kept.push(...empty)
  return kept
}

function getWeekStart(d: Date) {
  const date = new Date(d)
  const day = date.getUTCDay()
  const diff = date.getUTCDate() - day + (day === 0 ? -6 : 1) // adjust when day is sunday
  date.setUTCDate(diff)
  // setHours(0,0,0,0) is redundant for getUserLocalDate() dates but harmless if already UTC midnight
  date.setUTCHours(0, 0, 0, 0)
  return date
}
