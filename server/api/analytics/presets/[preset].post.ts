import { knownIntake } from '../../../../shared/nutrition-intake'
import { measuredPower } from '../../../../shared/power-gaps'
import { hasReadings, storedPowerZoneTimes } from '../../../../shared/zone-times'
import { readinessPercent } from '../../../../shared/readiness'
import { getReadinessHistories, getReadinessScales } from '../../../utils/readiness-scale'
import { NOT_TEMPLATE_WHERE, PLANNED_SESSION_WHERE } from '../../../utils/planned-sessions'
import {
  getStressScore,
  getTssLoad,
  WORKOUT_LOAD_SELECT,
  type WorkoutLoad
} from '../../../../shared/training-load'
import { z } from 'zod'
import type { ChartColor } from '#shared/colors/chart-color'
import { createError, defineEventHandler, getRouterParam, readBody } from 'h3'
import { getServerSession } from '../../../utils/session'
import { getAnalyticsViewer } from '../../../utils/acting-as-athlete'
import {
  resolveAnalyticsScopeUserIds,
  type AnalyticsScopeInput
} from '../../../utils/analyticsScope'
import { prisma } from '../../../utils/db'
import { resolveDisplayZones, sampleZoneIndex } from '../../../utils/analytics/display-zones'
import { sportSettingsRepository } from '../../../utils/repositories/sportSettingsRepository'
import {
  attachStreamsToWorkouts,
  type WorkoutStreamSeriesField
} from '../../../utils/repositories/workoutStreamRepository'
import { calculateBestPowers } from '../../../utils/analytics/best-power'
import { rangeDays, timestampRange, usableTimezone } from '../../../utils/analytics/local-days'
import { getUserLocalDate } from '../../../utils/date'
import { toSleepHours } from '../../../utils/wellness'
import { storedSportTypes } from '../../../../app/utils/activity-types'
import { findWorkoutFtp, usesGeneralFtp } from '../../../utils/workout-ftp'
import { loadFtpHistory, type FtpHistory } from '../../../utils/repositories/userRepository'
import {
  LOAD_HISTORY_DAYS,
  calculateTSB,
  correctWellnessLoads,
  loadRowsForUsers
} from '../../../utils/training-stress'
import { sampleCoverageSeconds } from '../../../utils/interval-detection'

type PresetRoute =
  | 'compliance'
  | 'planned-vs-completed'
  | 'power-duration'
  | 'correlation'
  | 'team-heatmap'
  | 'team-comparison'

interface PresetRequestBody {
  scope?: AnalyticsScopeInput
  timeRange?: {
    startDate?: string
    endDate?: string
  }
  presetOptions?: Record<string, any>
}

const DAY_MS = 24 * 60 * 60 * 1000
const MAX_RANGE_DAYS = 20 * 366
// Presets may look back further than the requested range (ACWR needs 28 extra days).
const MAX_BUCKETS = MAX_RANGE_DAYS + 60

const RUNNING_TYPES = storedSportTypes(['Run'])

const CHART_COLORS = [
  'blue',
  'green',
  'amber',
  'red',
  'purple',
  'cyan',
  'orange'
] as const satisfies readonly ChartColor[]

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  const user = session?.user as any

  if (!user?.id) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const preset = getRouterParam(event, 'preset') as PresetRoute | undefined
  if (
    !preset ||
    ![
      'compliance',
      'planned-vs-completed',
      'power-duration',
      'correlation',
      'team-heatmap',
      'team-comparison'
    ].includes(preset)
  ) {
    throw createError({ statusCode: 404, statusMessage: 'Unknown analytics preset endpoint' })
  }

  const body = (await readBody<PresetRequestBody>(event)) ?? {}
  const scope = body.scope || { target: 'self' }
  const { startDate, endDate } = resolveTimeRange(body.timeRange)
  const userIds = await resolveAnalyticsScopeUserIds(getAnalyticsViewer(user.id, session), scope)

  if (userIds.length === 0) {
    return preset === 'team-heatmap' ? emptyHeatmap() : emptyChart()
  }

  switch (preset) {
    case 'compliance':
      return await buildComplianceChart(userIds, startDate, endDate, body.presetOptions || {})
    case 'planned-vs-completed':
      return await buildPlannedVsCompletedChart(
        userIds,
        startDate,
        endDate,
        body.presetOptions || {}
      )
    case 'power-duration':
      return await buildPowerDurationChart(userIds, startDate, endDate, body.presetOptions || {})
    case 'correlation':
      return await buildCorrelationChart(userIds, startDate, endDate, body.presetOptions || {})
    case 'team-heatmap':
      return await buildTeamHeatmap(userIds, startDate, endDate, body.presetOptions || {})
    case 'team-comparison':
      return await buildTeamComparisonChart(userIds, startDate, endDate, body.presetOptions || {})
  }
})

async function loadTimezones(userIds: string[]) {
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, timezone: true }
  })
  const zones = new Map(users.map((user) => [user.id, usableTimezone(user.timezone)]))
  return new Map(userIds.map((userId) => [userId, zones.get(userId) || 'UTC']))
}

/** Selects the workouts of the range, by the calendar days of each athlete. */
function workoutRangeWhere(zones: Map<string, string>, startDate: Date, endDate: Date) {
  return zoneRangeWhere(zones, (zone) => timestampRange(startDate, endDate, zone))
}

/** The same for records stored as a calendar day, such as wellness and planned workouts. */
function dayRangeWhere(zones: Map<string, string>, startDate: Date, endDate: Date) {
  return zoneRangeWhere(zones, (zone) => {
    const { first, last } = rangeDays(startDate, endDate, zone)
    return { gte: first, lte: last }
  })
}

function zoneRangeWhere(
  zones: Map<string, string>,
  dateFilter: (zone: string) => { gte: Date; lte: Date }
) {
  const byZone = new Map<string, string[]>()
  for (const [userId, zone] of zones) {
    byZone.set(zone, [...(byZone.get(zone) || []), userId])
  }
  const clauses = Array.from(byZone, ([zone, ids]) => ({
    userId: { in: ids },
    date: dateFilter(zone)
  }))
  return clauses.length === 1 ? clauses[0]! : { OR: clauses }
}

/** Replaces each workout's timestamp by the athlete's calendar day, for bucketing. */
function toLocalDays<T extends { userId: string; date: Date }>(
  workouts: T[],
  zones: Map<string, string>
) {
  return workouts.map((workout) => ({
    ...workout,
    date: getUserLocalDate(zones.get(workout.userId) || 'UTC', workout.date)
  }))
}

/** The first and last calendar day that any of the athletes has in the range. */
function dayBucketRange(zones: Map<string, string>, startDate: Date, endDate: Date) {
  const days = Array.from(new Set(zones.values()), (zone) => rangeDays(startDate, endDate, zone))
  return {
    first: new Date(Math.min(...days.map((day) => day.first.getTime()))),
    last: new Date(Math.max(...days.map((day) => day.last.getTime())))
  }
}

/** The range that buckets of workouts must span: an athlete's day may lie outside the UTC days. */
function workoutBucketRange(zones: Map<string, string>, startDate: Date, endDate: Date) {
  const days = Array.from(new Set(zones.values()), (zone) => rangeDays(startDate, endDate, zone))
  return {
    first: new Date(Math.min(startDate.getTime(), ...days.map((day) => day.first.getTime()))),
    last: new Date(Math.max(endDate.getTime(), ...days.map((day) => day.last.getTime())))
  }
}

function emptyChart() {
  return { labels: [], datasets: [] }
}

function emptyHeatmap() {
  return {
    chartType: 'heatmap' as const,
    xLabels: [],
    yLabels: [],
    matrix: []
  }
}

function resolveTimeRange(timeRange?: PresetRequestBody['timeRange']) {
  const endDate = timeRange?.endDate ? new Date(timeRange.endDate) : new Date()
  const startDate = timeRange?.startDate
    ? new Date(timeRange.startDate)
    : new Date(endDate.getTime() - 90 * DAY_MS)

  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid time range dates' })
  }
  if (startDate > endDate) {
    throw createError({ statusCode: 400, statusMessage: 'Start date must not be after end date' })
  }
  if (endDate.getTime() - startDate.getTime() > MAX_RANGE_DAYS * DAY_MS) {
    throw createError({ statusCode: 400, statusMessage: 'Time range is too long' })
  }

  return { startDate, endDate }
}

function toDayKey(date: Date | string) {
  return new Date(date).toISOString().split('T')[0] || ''
}

function startOfUtcWeek(date: Date | string) {
  const value = new Date(date)
  const day = value.getUTCDay()
  const diff = value.getUTCDate() - day + (day === 0 ? -6 : 1)
  value.setUTCDate(diff)
  value.setUTCHours(0, 0, 0, 0)
  return value
}

function toWeekKey(date: Date | string) {
  return toDayKey(startOfUtcWeek(date))
}

function buildBuckets(firstDay: Date, lastDay: Date, stepDays: number) {
  const buckets: string[] = []
  const cursor = new Date(firstDay)

  while (cursor <= lastDay) {
    if (buckets.length >= MAX_BUCKETS) {
      throw createError({ statusCode: 400, statusMessage: 'Time range is too long' })
    }
    buckets.push(toDayKey(cursor))
    cursor.setUTCDate(cursor.getUTCDate() + stepDays)
  }

  return buckets
}

function buildDailyBuckets(startDate: Date, endDate: Date) {
  const firstDay = new Date(startDate)
  firstDay.setUTCHours(0, 0, 0, 0)
  return buildBuckets(firstDay, endDate, 1)
}

function buildWeeklyBuckets(startDate: Date, endDate: Date) {
  return buildBuckets(startOfUtcWeek(startDate), startOfUtcWeek(endDate), 7)
}

function addToBucket(map: Map<string, number>, key: string, amount: number) {
  map.set(key, (map.get(key) || 0) + amount)
}

/** The value of each day, averaged over the athletes that have one. */
function averageByDay<T extends { date: Date }>(
  items: T[],
  buckets: string[],
  valueOf: (item: T) => number | null
) {
  const byDay = new Map<string, number[]>()
  for (const item of items) {
    const value = valueOf(item)
    if (value === null) continue
    const key = toDayKey(item.date)
    byDay.set(key, [...(byDay.get(key) ?? []), value])
  }
  return buckets.map((key) => {
    const values = byDay.get(key)
    if (!values) return null
    if (values.length === 1) return values[0]!
    return round(values.reduce((sum, value) => sum + value, 0) / values.length)
  })
}

/** Null on a day without an intake or a target, where nobody knows how far off it was. */
function macroDelta(intake: number | null, goal: number | null) {
  return intake === null || goal === null ? null : round(intake - goal)
}

function round(value: number, digits = 1) {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

function resolveWorkoutValue(
  workout: WorkoutLoad & { durationSec?: number | null },
  mode: 'volume' | 'load'
) {
  return mode === 'load' ? getTssLoad(workout) : Number(workout.durationSec || 0) / 3600
}

function normalizeWorkoutType(type?: string | null) {
  if (!type) return 'Unspecified'
  return type.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
}

function buildSingleSeriesChart(
  labels: string[],
  label: string,
  data: (number | null)[],
  color: ChartColor = CHART_COLORS[0]
) {
  return {
    labels,
    datasets: [{ label, data, color, type: 'bar' as const }]
  }
}

function addAverageDataset(
  labels: string[],
  datasets: Array<{ data: (number | null)[]; color?: string }>,
  label: string
) {
  if (!datasets.length) return null

  return {
    label,
    data: labels.map((_, index) => {
      const values = datasets
        .map((dataset) => dataset.data[index])
        .filter((value) => typeof value === 'number')
      if (!values.length) return null
      return round(values.reduce((sum, value) => sum + value, 0) / values.length)
    }),
    color: CHART_COLORS[2],
    type: 'line' as const
  }
}

async function buildComplianceChart(
  userIds: string[],
  startDate: Date,
  endDate: Date,
  presetOptions: Record<string, any>
) {
  const mode = presetOptions.mode as string
  const zones = await loadTimezones(userIds)
  const range = workoutBucketRange(zones, startDate, endDate)

  if (mode === 'discipline-mix' || mode === 'workout-type-distribution') {
    const workouts = await prisma.workout.findMany({
      where: {
        ...workoutRangeWhere(zones, startDate, endDate),
        isDuplicate: false
      },
      select: {
        type: true,
        durationSec: true
      }
    })

    const totals = new Map<string, number>()
    for (const workout of workouts) {
      const key = normalizeWorkoutType(workout.type)
      const value = mode === 'discipline-mix' ? Number(workout.durationSec || 0) / 3600 : 1
      addToBucket(totals, key, value)
    }

    const labels = Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([label]) => label)

    return {
      labels,
      datasets: [
        {
          label: mode === 'discipline-mix' ? 'Hours' : 'Sessions',
          data: labels.map((label) => round(totals.get(label) || 0)),
          color: CHART_COLORS[0],
          type: 'bar' as const
        }
      ]
    }
  }

  if (mode === 'session-density') {
    const buckets = buildWeeklyBuckets(range.first, range.last)
    const records = await prisma.workout.findMany({
      where: {
        ...workoutRangeWhere(zones, startDate, endDate),
        isDuplicate: false
      },
      select: { userId: true, date: true }
    })
    const workouts = toLocalDays(records, zones)

    const totals = new Map<string, number>()
    for (const workout of workouts) {
      addToBucket(totals, toWeekKey(workout.date), 1)
    }

    return buildSingleSeriesChart(
      buckets,
      'Completed Sessions',
      buckets.map((key) => totals.get(key) || 0)
    )
  }

  if (mode === 'training-consistency') {
    const buckets = buildWeeklyBuckets(range.first, range.last)
    const records = await prisma.workout.findMany({
      where: {
        ...workoutRangeWhere(zones, startDate, endDate),
        isDuplicate: false
      },
      select: { userId: true, date: true }
    })
    const workouts = toLocalDays(records, zones)

    const daysByBucket = new Map<string, Set<string>>()
    for (const bucket of buckets) {
      daysByBucket.set(bucket, new Set())
    }

    for (const workout of workouts) {
      daysByBucket.get(toWeekKey(workout.date))?.add(toDayKey(workout.date))
    }

    const counts = buckets.map((bucket) => daysByBucket.get(bucket)?.size || 0)
    const rolling = counts.map((_, index) => {
      const slice = counts.slice(Math.max(0, index - 3), index + 1)
      return round(slice.reduce((sum, value) => sum + value, 0) / slice.length)
    })

    return {
      labels: buckets,
      datasets: [
        {
          label: 'Training Days',
          data: counts,
          color: CHART_COLORS[0],
          type: 'bar' as const
        },
        {
          label: '4 Week Avg',
          data: rolling,
          color: CHART_COLORS[2],
          type: 'line' as const
        }
      ]
    }
  }

  if (mode === 'aerobic-decoupling') {
    const buckets = buildDailyBuckets(range.first, range.last)
    const records = await prisma.workout.findMany({
      where: {
        ...workoutRangeWhere(zones, startDate, endDate),
        isDuplicate: false,
        durationSec: { gte: 1800 } // At least 30 min for meaningful decoupling
      },
      select: { userId: true, date: true, durationSec: true, decoupling: true },
      orderBy: { date: 'asc' }
    })
    const workouts = toLocalDays(records, zones)

    // The chart has one point for each day; longer sessions count for more in it.
    const weighted = new Map<string, number>()
    const seconds = new Map<string, number>()
    for (const item of workouts) {
      if (item.decoupling === null) continue
      const key = toDayKey(item.date)
      const duration = Number(item.durationSec)
      addToBucket(weighted, key, Number(item.decoupling) * duration)
      addToBucket(seconds, key, duration)
    }

    return {
      labels: buckets,
      datasets: [
        {
          label: 'Aerobic Decoupling',
          data: buckets.map((key) =>
            seconds.has(key) ? weighted.get(key)! / seconds.get(key)! : null
          ),
          color: CHART_COLORS[1],
          type: 'line' as const,
          spanGaps: true
        }
      ]
    }
  }

  if (mode === 'acwr') {
    const buckets = buildDailyBuckets(range.first, range.last)
    const historyStart = new Date(startDate.getTime() - 28 * 24 * 60 * 60 * 1000)
    const workoutHistoryBuckets = buildDailyBuckets(
      new Date(range.first.getTime() - 28 * DAY_MS),
      range.last
    )
    const historyIndexByDay = new Map(workoutHistoryBuckets.map((day, index) => [day, index]))
    const records = await prisma.workout.findMany({
      where: {
        ...workoutRangeWhere(zones, historyStart, endDate),
        isDuplicate: false
      },
      select: { userId: true, date: true, ...WORKOUT_LOAD_SELECT },
      orderBy: { date: 'asc' }
    })
    const workouts = toLocalDays(records, zones)

    const userLoadByDay = new Map<string, Map<string, number>>()
    for (const userId of userIds) {
      userLoadByDay.set(userId, new Map(workoutHistoryBuckets.map((bucket) => [bucket, 0])))
    }

    for (const item of workouts) {
      const dayKey = toDayKey(item.date)
      const current = userLoadByDay.get(item.userId)
      if (!current) continue
      const load = getStressScore(item)
      current.set(dayKey, Number(current.get(dayKey) || 0) + load)
    }

    const datasets = userIds.map((userId, idx) => {
      const history = workoutHistoryBuckets.map((day) => ({
        date: day,
        load: Number(userLoadByDay.get(userId)?.get(day) || 0)
      }))

      return {
        label: userIds.length > 1 ? `Athlete ${idx + 1}` : 'ACWR',
        data: buckets.map((day) => {
          const dayIdx = historyIndexByDay.get(day)
          if (dayIdx === undefined) return null

          // Acute: 7-day average
          const acuteSlice = history.slice(Math.max(0, dayIdx - 6), dayIdx + 1)
          const acute = acuteSlice.reduce((sum, h) => sum + h.load, 0) / 7

          // Chronic: 28-day average
          const chronicSlice = history.slice(Math.max(0, dayIdx - 27), dayIdx + 1)
          const chronic = chronicSlice.reduce((sum, h) => sum + h.load, 0) / 28

          if (chronic <= 0) return null
          return round(acute / chronic, 2)
        }),
        color: CHART_COLORS[idx % CHART_COLORS.length],
        type: 'line' as const,
        spanGaps: true
      }
    })

    return { labels: buckets, datasets }
  }

  if (mode === 'prior-block-vs-current-block') {
    const buckets = buildWeeklyBuckets(range.first, range.last)
    const spanMs = endDate.getTime() - startDate.getTime()
    // The prior block ends right before this one. Calendar ranges stay whole days this way.
    const previousStartDate = new Date(startDate.getTime() - spanMs - 1)
    const previousEndDate = new Date(startDate.getTime() - 1)

    const [currentRecords, previousRecords] = await Promise.all([
      prisma.workout.findMany({
        where: {
          ...workoutRangeWhere(zones, startDate, endDate),
          isDuplicate: false
        },
        select: { userId: true, date: true, ...WORKOUT_LOAD_SELECT }
      }),
      prisma.workout.findMany({
        where: {
          ...workoutRangeWhere(zones, previousStartDate, previousEndDate),
          isDuplicate: false
        },
        select: { userId: true, date: true, ...WORKOUT_LOAD_SELECT }
      })
    ])
    const currentWorkouts = toLocalDays(currentRecords, zones)
    const previousWorkouts = toLocalDays(previousRecords, zones)

    const currentTotals = new Map<string, number>()
    const previousTotals = new Map<string, number>()

    for (const workout of currentWorkouts) {
      addToBucket(currentTotals, toWeekKey(workout.date), getTssLoad(workout))
    }

    // By days into the block, not by calendar week: the two blocks start on different weekdays,
    // so the prior one can touch a week more than this one.
    const blockDays = new Map(
      Array.from(new Set(zones.values()), (zone) => [
        zone,
        rangeDays(startDate, endDate, zone).first.getTime() -
          rangeDays(previousStartDate, previousEndDate, zone).first.getTime()
      ])
    )
    for (const workout of previousWorkouts) {
      const shift = blockDays.get(zones.get(workout.userId) || 'UTC') || 0
      const aligned = new Date(workout.date.getTime() + shift)
      addToBucket(previousTotals, toWeekKey(aligned), getTssLoad(workout))
    }

    return {
      labels: buckets,
      datasets: [
        {
          label: 'Current Block',
          data: buckets.map((bucket) => round(currentTotals.get(bucket) || 0)),
          color: CHART_COLORS[0],
          type: 'bar' as const
        },
        {
          label: 'Prior Block',
          data: buckets.map((bucket) => round(previousTotals.get(bucket) || 0)),
          color: CHART_COLORS[5],
          type: 'line' as const
        }
      ]
    }
  }

  const days = dayBucketRange(zones, startDate, endDate)
  const buckets = buildWeeklyBuckets(days.first, days.last)
  const planned = await prisma.plannedWorkout.findMany({
    where: {
      ...dayRangeWhere(zones, startDate, endDate),
      AND: [PLANNED_SESSION_WHERE, NOT_TEMPLATE_WHERE]
    },
    select: {
      date: true,
      completed: true
    }
  })

  const totals = new Map<string, number>()
  const completed = new Map<string, number>()

  for (const workout of planned) {
    const key = toWeekKey(workout.date)
    addToBucket(totals, key, 1)
    if (workout.completed) addToBucket(completed, key, 1)
  }

  const completion = buckets.map((key) => {
    const total = totals.get(key) || 0
    if (total === 0) return 0
    return round(((completed.get(key) || 0) / total) * 100)
  })

  return {
    labels: buckets,
    datasets: [
      {
        label: 'Completion Rate',
        data: completion,
        color: CHART_COLORS[mode === 'adherence-trend' ? 0 : 2],
        type: mode === 'adherence-trend' ? ('line' as const) : ('bar' as const)
      }
    ]
  }
}

async function buildPlannedVsCompletedChart(
  userIds: string[],
  startDate: Date,
  endDate: Date,
  presetOptions: Record<string, any>
) {
  const mode = (presetOptions.mode as 'volume' | 'load') || 'volume'
  const zones = await loadTimezones(userIds)
  const range = workoutBucketRange(zones, startDate, endDate)
  const buckets = buildWeeklyBuckets(range.first, range.last)

  const [planned, records] = await Promise.all([
    prisma.plannedWorkout.findMany({
      where: {
        ...dayRangeWhere(zones, startDate, endDate),
        AND: [PLANNED_SESSION_WHERE, NOT_TEMPLATE_WHERE]
      },
      select: {
        date: true,
        durationSec: true,
        tss: true
      }
    }),
    prisma.workout.findMany({
      where: {
        ...workoutRangeWhere(zones, startDate, endDate),
        isDuplicate: false
      },
      select: {
        userId: true,
        date: true,
        durationSec: true,
        ...WORKOUT_LOAD_SELECT
      }
    })
  ])
  const workouts = toLocalDays(records, zones)

  const plannedTotals = new Map<string, number>()
  const completedTotals = new Map<string, number>()

  for (const item of planned) {
    addToBucket(plannedTotals, toWeekKey(item.date), resolveWorkoutValue(item, mode))
  }

  for (const item of workouts) {
    addToBucket(completedTotals, toWeekKey(item.date), resolveWorkoutValue(item, mode))
  }

  return {
    labels: buckets,
    datasets: [
      {
        label: mode === 'load' ? 'Planned TSS' : 'Planned Hours',
        data: buckets.map((key) => round(plannedTotals.get(key) || 0)),
        color: CHART_COLORS[0],
        type: 'bar' as const
      },
      {
        label: mode === 'load' ? 'Completed TSS' : 'Completed Hours',
        data: buckets.map((key) => round(completedTotals.get(key) || 0)),
        color: CHART_COLORS[2],
        type: 'line' as const
      }
    ]
  }
}

async function buildCorrelationChart(
  userIds: string[],
  startDate: Date,
  endDate: Date,
  presetOptions: Record<string, any>
) {
  const mode = presetOptions.mode as string
  const zones = await loadTimezones(userIds)
  const days = dayBucketRange(zones, startDate, endDate)

  if (mode === 'blood-pressure-trend') {
    const buckets = buildDailyBuckets(days.first, days.last)
    const wellness = await prisma.wellness.findMany({
      where: dayRangeWhere(zones, startDate, endDate),
      select: {
        date: true,
        systolic: true,
        diastolic: true
      },
      orderBy: { date: 'asc' }
    })

    return {
      labels: buckets,
      datasets: [
        {
          label: 'Systolic',
          data: averageByDay(wellness, buckets, (item) => item.systolic || null),
          color: CHART_COLORS[0],
          type: 'line' as const
        },
        {
          label: 'Diastolic',
          data: averageByDay(wellness, buckets, (item) => item.diastolic || null),
          color: CHART_COLORS[3],
          type: 'line' as const
        }
      ]
    }
  }

  if (mode === 'hrv-rhr-dual-axis') {
    const buckets = buildDailyBuckets(days.first, days.last)
    const wellness = await prisma.wellness.findMany({
      where: dayRangeWhere(zones, startDate, endDate),
      select: {
        date: true,
        hrv: true,
        restingHr: true
      },
      orderBy: { date: 'asc' }
    })

    return {
      labels: buckets,
      datasets: [
        {
          label: 'HRV',
          data: averageByDay(wellness, buckets, (item) => item.hrv),
          color: CHART_COLORS[4],
          type: 'line' as const
        },
        {
          label: 'Resting HR',
          data: averageByDay(wellness, buckets, (item) => item.restingHr),
          color: CHART_COLORS[3],
          yAxisID: 'y1' as const,
          type: 'line' as const
        }
      ]
    }
  }

  if (mode === 'macro-accuracy-delta') {
    const buckets = buildDailyBuckets(days.first, days.last)
    const nutrition = await prisma.nutrition.findMany({
      where: dayRangeWhere(zones, startDate, endDate),
      select: {
        date: true,
        carbs: true,
        carbsGoal: true,
        protein: true,
        proteinGoal: true,
        fat: true,
        fatGoal: true
      },
      orderBy: { date: 'asc' }
    })

    return {
      labels: buckets,
      datasets: [
        {
          label: 'Carbs Delta',
          data: averageByDay(nutrition, buckets, (day) =>
            macroDelta(knownIntake(day, 'carbs'), day.carbsGoal)
          ),
          color: CHART_COLORS[0],
          type: 'bar' as const
        },
        {
          label: 'Protein Delta',
          data: averageByDay(nutrition, buckets, (day) =>
            macroDelta(knownIntake(day, 'protein'), day.proteinGoal)
          ),
          color: CHART_COLORS[1],
          type: 'bar' as const
        },
        {
          label: 'Fat Delta',
          data: averageByDay(nutrition, buckets, (day) =>
            macroDelta(knownIntake(day, 'fat'), day.fatGoal)
          ),
          color: CHART_COLORS[2],
          type: 'bar' as const
        }
      ]
    }
  }

  if (mode === 'hrv-recovery' || mode === 'sleep-recovery') {
    const wellness = await prisma.wellness.findMany({
      where: dayRangeWhere(zones, startDate, endDate),
      select: {
        date: true,
        hrv: true,
        sleepHours: true,
        sleepSecs: true,
        recoveryScore: true
      },
      orderBy: { date: 'asc' }
    })
    const readingOf = (item: (typeof wellness)[number]) =>
      mode === 'hrv-recovery' ? item.hrv : toSleepHours(item.sleepHours, item.sleepSecs)

    return {
      labels: [],
      datasets: [
        {
          label: mode === 'hrv-recovery' ? 'HRV vs Recovery' : 'Sleep vs Recovery',
          data: wellness
            .filter((item) => readingOf(item) !== null && item.recoveryScore !== null)
            .map((item) => ({
              x: Number(readingOf(item)),
              y: Number(item.recoveryScore),
              date: item.date
            })),
          color: CHART_COLORS[0],
          type: 'line' as const,
          showLine: false
        }
      ]
    }
  }

  const [wellness, records] = await Promise.all([
    prisma.wellness.findMany({
      where: dayRangeWhere(zones, startDate, endDate),
      select: {
        id: true,
        userId: true,
        date: true,
        readiness: true,
        lastSource: true,
        recoveryScore: true
      }
    }),
    prisma.workout.findMany({
      where: {
        ...workoutRangeWhere(zones, startDate, endDate),
        isDuplicate: false
      },
      select: {
        userId: true,
        date: true,
        ...WORKOUT_LOAD_SELECT,
        overallScore: true
      }
    })
  ])
  const workouts = toLocalDays(records, zones)

  const [readinessScales, readinessHistories] = await Promise.all([
    getReadinessScales([...new Set(wellness.map((item) => item.userId))]),
    getReadinessHistories(wellness)
  ])
  const wellnessByDay = new Map<
    string,
    { readiness: number | null; recoveryScore: number | null }
  >()
  for (const item of wellness) {
    wellnessByDay.set(`${item.userId}::${toDayKey(item.date)}`, {
      // On the scale of the recovery score, which stands in for a missing readiness.
      readiness:
        item.readiness == null
          ? null
          : readinessPercent(item.readiness, {
              lastSource: item.lastSource,
              history: readinessHistories.get(item.id),
              readinessScale: readinessScales.get(item.userId)
            }),
      recoveryScore: item.recoveryScore
    })
  }

  return {
    labels: [],
    datasets: [
      {
        label: mode === 'readiness-performance' ? 'Readiness vs Performance' : 'Wellness vs Load',
        data: workouts
          .map((workout) => {
            const wellnessForDay = wellnessByDay.get(`${workout.userId}::${toDayKey(workout.date)}`)
            const x =
              mode === 'readiness-performance'
                ? (wellnessForDay?.readiness ?? wellnessForDay?.recoveryScore ?? null)
                : (wellnessForDay?.recoveryScore ?? wellnessForDay?.readiness ?? null)
            const y = mode === 'readiness-performance' ? workout.overallScore : getTssLoad(workout)

            if (x === null || y === null || y <= 0) return null
            return { x, y, date: workout.date }
          })
          .filter(Boolean),
        color: CHART_COLORS[2],
        type: 'line' as const,
        showLine: false
      }
    ]
  }
}

async function buildPowerDurationChart(
  userIds: string[],
  startDate: Date,
  endDate: Date,
  presetOptions: Record<string, any>
) {
  const mode = presetOptions.mode as string
  const [users, defaultSettings] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: {
        id: true,
        timezone: true,
        ftp: true,
        lthr: true,
        maxHr: true
      }
    }),
    loadDefaultSportSettings(userIds)
  ])
  const zoneById = new Map(users.map((user) => [user.id, usableTimezone(user.timezone)]))
  const zones = new Map(userIds.map((userId) => [userId, zoneById.get(userId) || 'UTC']))
  const userProfiles = new Map(
    users.map((user) => [
      user.id,
      {
        ftp: defaultSettings.get(user.id)?.ftp || user.ftp || null,
        lthr: defaultSettings.get(user.id)?.lthr || user.lthr || null,
        maxHr: defaultSettings.get(user.id)?.maxHr || user.maxHr || null,
        powerZones: defaultSettings.get(user.id)?.powerZones,
        hrZones: defaultSettings.get(user.id)?.hrZones
      }
    ])
  )
  const range = workoutBucketRange(zones, startDate, endDate)
  const workoutRecords = await prisma.workout.findMany({
    where: {
      ...workoutRangeWhere(zones, startDate, endDate),
      ...(mode === 'weekly-pace-zones' && { type: { in: RUNNING_TYPES } }),
      isDuplicate: false
    },
    select: {
      id: true,
      userId: true,
      date: true,
      type: true,
      source: true,
      durationSec: true,
      ftp: true,
      averageWatts: true,
      averageHr: true,
      intensity: true
    },
    orderBy: { date: 'asc' }
  })

  const requiredSeries: WorkoutStreamSeriesField[] =
    mode === 'weekly-hr-zones'
      ? ['time', 'heartrate', 'hrZoneTimes']
      : mode === 'weekly-pace-zones'
        ? ['time', 'velocity']
        : ['time', 'watts']
  if (mode === 'weekly-power-zones') requiredSeries.push('extrasMeta', 'powerZoneTimes')
  const workouts = await attachStreamsToWorkouts(toLocalDays(workoutRecords, zones), {
    series: requiredSeries
  })

  // A sport other than cycling is measured against its own threshold only, never the general FTP
  const sportFtps = new Map<string, Promise<number | null>>()
  const findSportFtp = (workout: (typeof workouts)[number]) => {
    // Intervals.icu stores the one of the sport with the workout
    if (workout.source === 'intervals' && workout.ftp) return Promise.resolve(workout.ftp)
    const key = `${workout.userId}:${workout.type}`
    let ftp = sportFtps.get(key)
    if (!ftp) {
      ftp = findWorkoutFtp(workout.userId, { ...workout, source: '', ftp: null })
      sportFtps.set(key, ftp)
    }
    return ftp
  }

  if (mode === 'weekly-power-zones' || mode === 'weekly-hr-zones' || mode === 'weekly-pace-zones') {
    const buckets = buildWeeklyBuckets(range.first, range.last)
    const type =
      mode === 'weekly-power-zones' ? 'power' : mode === 'weekly-hr-zones' ? 'hr' : 'pace'

    // Use one explicit boundary set for the entire response. Mixing each athlete's
    // profile while rendering one shared stack makes the same zone index mean
    // different intensities across the selected roster.
    const referenceProfile = userProfiles.get(userIds[0] || '')
    const runSettings =
      type === 'pace'
        ? await sportSettingsRepository.getForActivityType(userIds[0] || '', 'Run')
        : null
    const zoneTemplate = resolveDisplayZones(type === 'pace' ? runSettings : referenceProfile)[type]
    if (type === 'hr' && zoneTemplate.length === 0) {
      return {
        labels: [],
        datasets: [],
        unsupportedReason: 'Set a max heart rate or threshold heart rate to see heart rate zones.'
      }
    }
    if (type === 'power' && zoneTemplate.length === 0) {
      return { labels: [], datasets: [], unsupportedReason: 'Set an FTP to see power zones.' }
    }
    if (type === 'pace' && zoneTemplate.length === 0) {
      return {
        labels: [],
        datasets: [],
        unsupportedReason: 'Set a threshold pace to see pace zones.'
      }
    }
    const templateLabels = zoneTemplate.map((zone) => zone.name)

    const weeklyTotals = new Map<string, number[]>()
    for (const bucket of buckets) {
      weeklyTotals.set(bucket, new Array(templateLabels.length).fill(0))
    }

    for (const workout of workouts) {
      const bucket = weeklyTotals.get(toWeekKey(workout.date))
      if (!bucket) continue

      // The power zones are those of cycling. Another sport counts by the same share of its own
      // threshold, and not at all without one.
      let powerScale = 1
      if (type === 'power' && !usesGeneralFtp(workout.type)) {
        const sportFtp = await findSportFtp(workout)
        if (!sportFtp || !referenceProfile?.ftp) continue
        powerScale = referenceProfile.ftp / sportFtp
      }

      const time = (workout.streams?.time as number[] | undefined) || []
      const values =
        type === 'power'
          ? measuredPower(workout.streams ?? {})
          : type === 'hr'
            ? (workout.streams?.heartrate as number[] | undefined) || []
            : (workout.streams?.velocity as number[] | undefined) || []

      if (time.length > 1 && values.length > 1 && hasReadings(values)) {
        const covered = sampleCoverageSeconds(time)
        for (let index = 0; index < time.length; index++) {
          const delta = covered[index]!
          if (delta <= 0) continue
          const value = values[index]
          const zoneIndex = sampleZoneIndex(
            powerScale === 1 || typeof value !== 'number' ? value : value * powerScale,
            zoneTemplate,
            type
          )
          if (zoneIndex !== -1) bucket[zoneIndex]! += delta
        }
      } else {
        // An average does not tell how the time was spread over the zones
        const stored =
          type === 'power'
            ? storedPowerZoneTimes(values, workout.streams?.powerZoneTimes)
            : type === 'hr'
              ? workout.streams?.hrZoneTimes
              : null
        // Times of another number of zones can't be told apart into these
        if (!Array.isArray(stored) || stored.length !== zoneTemplate.length) continue
        stored.forEach((seconds, zoneIndex) => (bucket[zoneIndex]! += Number(seconds) || 0))
      }
    }

    return {
      labels: buckets,
      datasets: templateLabels.map((label, index) => ({
        label,
        data: buckets.map((bucket) => {
          const totalSeconds = weeklyTotals.get(bucket)?.[index] || 0
          if (presetOptions.output === 'percent') {
            const weekTotal = (weeklyTotals.get(bucket) || []).reduce((s, v) => s + v, 0)
            return weekTotal > 0 ? round((totalSeconds / weekTotal) * 100) : 0
          }
          // One decimal would lose a few minutes in a zone
          return round(totalSeconds / 3600, 3)
        }),
        color: CHART_COLORS[index % CHART_COLORS.length],
        type: 'bar' as const
      }))
    }
  }

  if (mode === 'time-above-threshold') {
    const buckets = buildWeeklyBuckets(range.first, range.last)
    const totals = new Map<string, number>()
    /** Weeks with a hard workout whose time above threshold was not recorded. */
    const unknown = new Set<string>()
    // toLocalDays replaced the instant with the athlete's day; the FTP history is read by instant
    const recordedAt = new Map(workoutRecords.map((workout) => [workout.id, workout.date]))
    const ftpHistories = new Map<string, Promise<FtpHistory>>()
    const ftpHistoryOf = (userId: string) => {
      const history = ftpHistories.get(userId) ?? loadFtpHistory(userId)
      ftpHistories.set(userId, history)
      return history
    }
    const rideFtp = async (workout: (typeof workouts)[number]) => {
      if (workout.ftp) return workout.ftp
      const history = ftpHistoryOf(workout.userId)
      const ftp = await findWorkoutFtp(
        workout.userId,
        { ...workout, date: recordedAt.get(workout.id)! },
        () => history
      )
      // With a history, a missing FTP can be a deliberate gap between settings.
      return ftp ?? ((await history).changes?.length ? null : userProfiles.get(workout.userId)?.ftp)
    }
    for (const workout of workouts) {
      let seconds = 0
      const watts = (workout.streams?.watts as number[] | undefined) || []
      const time = (workout.streams?.time as number[] | undefined) || []
      const hasPower = time.length > 1 && watts.length > 1 && hasReadings(watts)
      const ftp = !hasPower
        ? 0
        : Number(
            usesGeneralFtp(workout.type) ? await rideFtp(workout) : await findSportFtp(workout)
          )

      if (ftp > 0) {
        const covered = sampleCoverageSeconds(time)
        for (let index = 0; index < time.length; index++) {
          const delta = covered[index]!
          if (delta <= 0) continue
          if (Number(watts[index] || 0) >= ftp) seconds += delta
        }
      } else if (Number(workout.intensity || 0) >= 1) {
        // An intensity factor does not tell how long the athlete was above it
        unknown.add(toWeekKey(workout.date))
      }

      addToBucket(totals, toWeekKey(workout.date), seconds / 3600)
    }

    return buildSingleSeriesChart(
      buckets,
      'Hours Above Threshold',
      buckets.map((bucket) => {
        const hours = totals.get(bucket) || 0
        return hours === 0 && unknown.has(bucket) ? null : round(hours, 3)
      }),
      CHART_COLORS[2]
    )
  }

  const targetDuration = Number(presetOptions.durationSec || 300)

  if (mode === 'power-duration-curve') {
    const durations = [5, 30, 60, 300, 1200]
    const bestByDuration = new Map<number, number>()

    // Only a power stream proves a best effort; a workout's average does not.
    for (const workout of workouts) {
      const bests = calculateBestPowers(
        workout.streams?.watts as number[] | undefined,
        workout.streams?.time as number[] | undefined,
        durations
      )

      durations.forEach((duration, index) => {
        if (bests[index]! > (bestByDuration.get(duration) || 0)) {
          bestByDuration.set(duration, bests[index]!)
        }
      })
    }

    return {
      labels: [],
      datasets: [
        {
          label: 'Best Power',
          data: durations
            .filter((duration) => bestByDuration.has(duration))
            .map((duration) => ({ x: duration, y: bestByDuration.get(duration)! })),
          color: CHART_COLORS[0],
          type: 'line' as const,
          showLine: true
        }
      ]
    }
  }

  const buckets = buildWeeklyBuckets(range.first, range.last)
  const bestPerWeek = new Map<string, number>()

  for (const workout of workouts) {
    const [best = 0] = calculateBestPowers(
      workout.streams?.watts as number[] | undefined,
      workout.streams?.time as number[] | undefined,
      [targetDuration]
    )

    // 0 means that no effort of this length was recorded
    if (best <= 0) continue
    const key = toWeekKey(workout.date)
    bestPerWeek.set(key, Math.max(bestPerWeek.get(key) || 0, best))
  }

  return {
    labels: buckets,
    datasets: [
      {
        label: `Best ${Math.round(targetDuration / 60)} min Power`,
        data: buckets.map((bucket) => bestPerWeek.get(bucket) ?? null),
        color: CHART_COLORS[0],
        type: 'line' as const
      }
    ]
  }
}

/** The fitness and fatigue of several athletes, as their own fitness charts show them. */
async function correctTeamLoads<
  T extends { userId: string; date: Date; ctl: number | null; atl: number | null }
>(records: T[], zones: Map<string, string>): Promise<T[]> {
  const recordsByUser = new Map<string, T[]>()
  const usersWithLoads = new Set<string>()
  let earliestStoredMs = Infinity
  for (const item of records) {
    const list = recordsByUser.get(item.userId)
    if (list) list.push(item)
    else recordsByUser.set(item.userId, [item])
    if (item.ctl != null && item.atl != null) {
      usersWithLoads.add(item.userId)
      earliestStoredMs = Math.min(earliestStoredMs, item.date.getTime())
    }
  }
  if (usersWithLoads.size === 0) return records

  const rowsByUser = await loadRowsForUsers(
    [...usersWithLoads],
    prisma,
    new Date(earliestStoredMs - LOAD_HISTORY_DAYS * DAY_MS)
  )
  const corrected = await Promise.all(
    [...recordsByUser].map(([userId, items]) =>
      correctWellnessLoads(userId, items, {
        timezone: zones.get(userId),
        rows: rowsByUser.get(userId)
      })
    )
  )
  return corrected.flat()
}

async function buildTeamHeatmap(
  userIds: string[],
  startDate: Date,
  endDate: Date,
  presetOptions: Record<string, any>
) {
  const mode = (presetOptions.mode as 'fatigue' | 'recovery') || 'fatigue'
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true, timezone: true }
  })
  const zoneById = new Map(users.map((user) => [user.id, usableTimezone(user.timezone)]))
  const zones = new Map(userIds.map((userId) => [userId, zoneById.get(userId) || 'UTC']))
  const records = await prisma.wellness.findMany({
    where: dayRangeWhere(zones, startDate, endDate),
    select: {
      userId: true,
      date: true,
      ctl: true,
      atl: true,
      recoveryScore: true
    }
  })
  const wellness = mode === 'fatigue' ? await correctTeamLoads(records, zones) : records

  const athletes = users
    .map((entry) => ({ id: entry.id, name: entry.name || 'Unknown athlete' }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const days = dayBucketRange(zones, startDate, endDate)
  const xLabels = buildDailyBuckets(days.first, days.last)

  // Keyed by id: two athletes may share a name.
  const values = new Map<string, number | null>()
  for (const item of wellness) {
    const value = mode === 'fatigue' ? calculateTSB(item.ctl, item.atl) : item.recoveryScore
    values.set(
      `${item.userId}::${toDayKey(item.date)}`,
      typeof value === 'number' ? round(value) : null
    )
  }

  const matrix = athletes.flatMap(({ id }) =>
    xLabels.map((day) => ({
      x: day,
      y: id,
      value: values.get(`${id}::${day}`) ?? null
    }))
  )

  return {
    chartType: 'heatmap' as const,
    xLabels,
    yLabels: athletes.map((athlete) => athlete.name),
    yKeys: athletes.map((athlete) => athlete.id),
    matrix,
    valueLabel: mode === 'fatigue' ? 'TSB' : 'Recovery'
  }
}

async function buildTeamComparisonChart(
  userIds: string[],
  startDate: Date,
  endDate: Date,
  presetOptions: Record<string, any>
) {
  const mode = presetOptions.mode as string
  const users = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, name: true, timezone: true }
  })
  const names = new Map(users.map((entry) => [entry.id, entry.name || 'Unknown athlete']))
  const zoneById = new Map(users.map((entry) => [entry.id, usableTimezone(entry.timezone)]))
  const zones = new Map(userIds.map((userId) => [userId, zoneById.get(userId) || 'UTC']))

  if (mode === 'compliance') {
    const planned = await prisma.plannedWorkout.findMany({
      where: {
        ...dayRangeWhere(zones, startDate, endDate),
        AND: [PLANNED_SESSION_WHERE, NOT_TEMPLATE_WHERE]
      },
      select: {
        userId: true,
        completed: true
      }
    })

    const totals = new Map<string, { total: number; completed: number }>()
    for (const userId of userIds) {
      totals.set(userId, { total: 0, completed: 0 })
    }

    for (const workout of planned) {
      const current = totals.get(workout.userId) || { total: 0, completed: 0 }
      current.total += 1
      if (workout.completed) current.completed += 1
      totals.set(workout.userId, current)
    }

    const rows = userIds
      .map((userId) => {
        const stats = totals.get(userId) || { total: 0, completed: 0 }
        return {
          name: names.get(userId) || 'Unknown athlete',
          value: stats.total === 0 ? 0 : round((stats.completed / stats.total) * 100)
        }
      })
      .sort((a, b) => b.value - a.value)

    const values = rows.map((row) => row.value)
    const teamAverage = values.length
      ? round(values.reduce((sum, value) => sum + value, 0) / values.length)
      : 0

    return {
      labels: rows.map((row) => row.name),
      datasets: [
        {
          label: 'Adherence %',
          data: values,
          color: CHART_COLORS[1],
          type: 'bar' as const
        },
        {
          label: 'Team Average',
          data: rows.map(() => teamAverage),
          color: CHART_COLORS[2],
          type: 'line' as const
        }
      ]
    }
  }

  const range =
    mode === 'ctl'
      ? dayBucketRange(zones, startDate, endDate)
      : workoutBucketRange(zones, startDate, endDate)
  const buckets = buildWeeklyBuckets(range.first, range.last)

  if (mode === 'ctl') {
    const records = await prisma.wellness.findMany({
      where: dayRangeWhere(zones, startDate, endDate),
      select: {
        userId: true,
        date: true,
        ctl: true,
        atl: true
      }
    })
    const wellness = await correctTeamLoads(records, zones)

    const weeklyTotals = new Map<string, Map<string, { total: number; count: number }>>()
    for (const userId of userIds) {
      const userMap = new Map<string, { total: number; count: number }>()
      for (const bucket of buckets) userMap.set(bucket, { total: 0, count: 0 })
      weeklyTotals.set(userId, userMap)
    }

    for (const item of wellness) {
      const bucket = toWeekKey(item.date)
      const current = weeklyTotals.get(item.userId)?.get(bucket)
      if (!current || item.ctl === null) continue
      current.total += Number(item.ctl)
      current.count += 1
    }

    const datasets = userIds.map((userId, index) => ({
      label: names.get(userId) || `Athlete ${index + 1}`,
      data: buckets.map((bucket) => {
        const current = weeklyTotals.get(userId)?.get(bucket)
        if (!current || current.count === 0) return null
        return round(current.total / current.count)
      }),
      color: CHART_COLORS[index % CHART_COLORS.length],
      type: 'line' as const
    }))

    const averageDataset = addAverageDataset(buckets, datasets, 'Squad Average')

    return {
      labels: buckets,
      datasets: averageDataset ? [...datasets, averageDataset] : datasets
    }
  }

  const records = await prisma.workout.findMany({
    where: {
      ...workoutRangeWhere(zones, startDate, endDate),
      isDuplicate: false
    },
    select: {
      userId: true,
      date: true,
      ...WORKOUT_LOAD_SELECT
    }
  })
  const workouts = toLocalDays(records, zones)

  const weeklyTotals = new Map<string, Map<string, number>>()
  for (const userId of userIds) {
    const userMap = new Map<string, number>()
    for (const bucket of buckets) userMap.set(bucket, 0)
    weeklyTotals.set(userId, userMap)
  }

  for (const workout of workouts) {
    const current = weeklyTotals.get(workout.userId)
    if (!current) continue
    current.set(
      toWeekKey(workout.date),
      (current.get(toWeekKey(workout.date)) || 0) + getTssLoad(workout)
    )
  }

  const datasets = userIds.map((userId, index) => ({
    label: names.get(userId) || `Athlete ${index + 1}`,
    data: buckets.map((bucket) => round(weeklyTotals.get(userId)?.get(bucket) || 0)),
    color: CHART_COLORS[index % CHART_COLORS.length],
    type: 'line' as const
  }))

  const averageDataset = addAverageDataset(
    buckets,
    datasets as Array<{ data: number[]; color?: string }>,
    'Squad Average'
  )

  return {
    labels: buckets,
    datasets: averageDataset ? [...datasets, averageDataset] : datasets
  }
}

async function loadDefaultSportSettings(userIds: string[]) {
  if (userIds.length === 0) {
    return new Map<
      string,
      {
        ftp?: number | null
        lthr?: number | null
        maxHr?: number | null
        powerZones?: unknown
        hrZones?: unknown
      }
    >()
  }
  if (userIds.length === 1) {
    const userId = userIds[0]!
    const settings = await sportSettingsRepository.getDefault(userId)
    return new Map(settings ? [[userId, settings]] : [])
  }

  const rows = await prisma.sportSettings.findMany({
    where: { userId: { in: userIds }, isDefault: true },
    select: {
      userId: true,
      ftp: true,
      lthr: true,
      maxHr: true,
      powerZones: true,
      hrZones: true
    }
  })
  return new Map(rows.map((row) => [row.userId, row]))
}
