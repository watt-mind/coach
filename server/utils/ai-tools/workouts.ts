import { SERVER_MESSAGES } from '../../../shared/server-messages'
import { readAverageSpeed } from '../../../shared/units'
import { withPlanOfLeg } from '../plan-leg'
import { refuseWrite } from './write-refusal'
import { assertSameTitle, SHOWN_TITLE } from './shown-title'
import { randomUUID } from 'node:crypto'
import { createError } from 'h3'
import type { Workout } from '@prisma/client'
import { tool } from 'ai'
import { z } from 'zod/v3'
import { prisma } from '../db'
import { workoutRepository } from '../repositories/workoutRepository'
import { plannedWorkoutRepository } from '../repositories/plannedWorkoutRepository'
import { updatePlannedWorkoutForUser } from '../planned-workout-service'
import { attachStreamToWorkout } from '../repositories/workoutStreamRepository'
import {
  DEFAULT_TIMEZONE,
  getStartOfDaysAgoUTC,
  getUserLocalDate,
  formatUserDate,
  formatDateUTC,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  parseCalendarDate,
  buildInvalidCalendarDateResult,
  parseIsoDateOrTimestamp,
  parseWorkoutInstant
} from '../../utils/date'
import type { AiSettings } from '../ai-user-settings'
import { buildToolIdempotencyKey, hashToolArgs, type ChatToolExecutionContext } from '../chat/turns'
import { assertNotOnFutureDay, getLastBegunDay } from '../planned-workout-completion'
import { assertLoggedOnPlanDay, getKnownTimezone } from '../planned-workout-linking'
import { currentZoneTimes } from '../training-metrics'
import type { McpToolRuntimeContext } from '../mcp/types'
import { hasProtectedIntervalsTags, mergeWorkoutTags, normalizeTagList } from '../workout-tags'
import { calculateWorkoutStress, recalculateStressAfterDate } from '../calculate-workout-stress'
import { metabolicService } from '../services/metabolicService'
import { deduplicationService, findStoredPrimary } from '../services/deduplicationService'
import { getCanonicalActivityType } from '../../../app/utils/activity-types'
import { isNutritionTrackingEnabled } from '../nutrition/feature'
import { isFutureWorkoutDay, workoutValueError } from '../workout-values'
import { editWorkout } from '../services/workoutEditService'
import { linkWorkoutForUser, unlinkWorkoutForUser } from '../services/workoutLinkService'
import { enqueueWorkoutAnalysis } from '../workout-analysis-enqueue'
import {
  isAnalysisInProgress,
  isAnalysisOutdated,
  noteText,
  replacesAnalyzedNote
} from '../../../shared/analysis-status'
import {
  getSessionRpe,
  getStressScore,
  getStressScoreFields,
  WORKOUT_LOAD_SELECT
} from '../../../shared/training-load'
import { getQuotaStatus } from '../quotas/engine'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { analyzePacingStrategy } from '../pacing'
import { resolveDecoupling } from '../workout-interval-analysis'
import { withStreamAverages } from '../workout-intervals'
import { hasReadings, sampleCoverageSeconds, type Interval } from '../interval-detection'
import {
  buildWorkoutAnalysisFactsV2,
  resolveActualIntervals,
  resolveIntervalRefs
} from '../workout-analysis-facts'
import { isRunningCadenceFamily, resolveCadenceUnit, workoutCadence } from '../../../shared/cadence'
import { sportSearchFilter } from '../../../shared/sport-family'
import { containsText } from '../../../shared/text-filter'

// get_workout_details output is an allowlist: whole records carry provider payloads
// (rawJson), share tokens and GPS data that must not reach the model or chat history.
const COMPLETED_DETAIL_FIELDS = [
  'id',
  'title',
  'description',
  'type',
  'tags',
  'durationSec',
  'elapsedTimeSec',
  'distanceMeters',
  'elevationGain',
  'averageWatts',
  'maxWatts',
  'normalizedPower',
  'weightedAvgWatts',
  'averageHr',
  'maxHr',
  'averageCadence',
  'maxCadence',
  'averageSpeed',
  'avgTemp',
  'trainer',
  'commute',
  'tss',
  'trainingLoad',
  'hrLoad',
  'trimp',
  'intensity',
  'kilojoules',
  'calories',
  'carbsUsed',
  'ftp',
  'variabilityIndex',
  'efficiencyFactor',
  'decoupling',
  'powerHrRatio',
  'polarizationIndex',
  'lrBalance',
  'workAboveFtp',
  'wPrime',
  'wBalDepletion',
  'strainScore',
  'rpe',
  'sessionRpe',
  'feel',
  'notes',
  'overallScore',
  'technicalScore',
  'effortScore',
  'pacingScore',
  'executionScore',
  'plannedWorkoutId'
]

const PLANNED_DETAIL_FIELDS = [
  'id',
  'title',
  'description',
  'type',
  'category',
  'startTime',
  'durationSec',
  'distanceMeters',
  'tss',
  'workIntensity',
  'targetArea',
  'structuredWorkout',
  'fuelingStrategy',
  'completed',
  'completionStatus'
]

const TRAINING_WEEK_FIELDS = [
  'id',
  'weekNumber',
  'startDate',
  'endDate',
  'volumeTargetMinutes',
  'tssTarget',
  'isRecovery',
  'focus',
  'focusLabel',
  'explanation'
]

function pickFields(record: Record<string, any>, fields: string[]) {
  return Object.fromEntries(
    fields.filter((field) => record[field] !== undefined).map((field) => [field, record[field]])
  )
}

function toPlannedDetails(planned: Record<string, any>) {
  return {
    ...pickFields(planned, PLANNED_DETAIL_FIELDS),
    date: planned.date ? formatDateUTC(planned.date) : undefined,
    trainingWeek: planned.trainingWeek
      ? pickFields(planned.trainingWeek, TRAINING_WEEK_FIELDS)
      : null
  }
}

// Stored run cadence can be one leg only; rides are passed through as they are
function runningCadence(workout: Record<string, any>) {
  if (!isRunningCadenceFamily(workout.type)) return {}
  return {
    averageCadence: workoutCadence(workout, workout.averageCadence),
    maxCadence: workoutCadence(workout, workout.maxCadence),
    cadenceUnit: resolveCadenceUnit(workout.type)
  }
}

function toCompletedDetails(workout: Record<string, any>, timezone: string) {
  const { streams, plannedWorkout } = workout
  const speed = readAverageSpeed(workout)

  return {
    ...pickFields(workout, COMPLETED_DETAIL_FIELDS),
    ...(workout.tss !== undefined && getStressScoreFields(workout)),
    ...(speed != null && { averageSpeed: speed }),
    ...runningCadence(workout),
    date: formatUserDate(workout.date, timezone),
    plannedWorkout: plannedWorkout
      ? {
          ...pickFields(plannedWorkout, PLANNED_DETAIL_FIELDS),
          ...(plannedWorkout.date ? { date: formatDateUTC(plannedWorkout.date) } : {})
        }
      : null,
    streams: streams
      ? {
          // Over the moving time, as the workout page has it. The stored one can include stops.
          avgPacePerKm:
            streams.avgPacePerKm && workout.durationSec && workout.distanceMeters
              ? workout.durationSec / 60 / (workout.distanceMeters / 1000)
              : streams.avgPacePerKm,
          paceVariability: streams.paceVariability,
          hrZoneTimes: streams.hrZoneTimes,
          powerZoneTimes: streams.powerZoneTimes,
          paceZones: streams.paceZones,
          pacingStrategy: streams.pacingStrategy
        }
      : null
  }
}

type LoadSettings = () => ReturnType<typeof sportSettingsRepository.getForActivityType>

function settingsForWorkout(userId: string, type: string): LoadSettings {
  let profile: Awaited<ReturnType<LoadSettings>> | undefined
  return async () => {
    if (profile === undefined)
      profile = await sportSettingsRepository.getForActivityType(userId, type)
    return profile
  }
}

async function withCurrentZoneTimes(loadSettings: LoadSettings, workout: Record<string, any>) {
  const stream = workout.streams
  if (!stream?.heartrate?.length && !stream?.watts?.length) return workout

  const settings = await loadSettings()
  return { ...workout, streams: { ...stream, ...currentZoneTimes(stream, settings, workout.type) } }
}

// The stored pacing verdict is from the import, when it was not known yet whether the splits of this
// session can be compared. The workout page decides that when it is opened, so chat does too.
async function withCurrentPacing(loadSettings: LoadSettings, workout: Record<string, any>) {
  const lapSplits = workout.streams?.lapSplits
  if (!Array.isArray(lapSplits) || lapSplits.length === 0) return workout

  let facts: ReturnType<typeof buildWorkoutAnalysisFactsV2> | undefined
  try {
    facts = buildWorkoutAnalysisFactsV2({
      workout: workout as any,
      sportSettings: await loadSettings(),
      plannedWorkout: workout.plannedWorkout
    })
  } catch (error) {
    console.error('get_workout_details pacing check failed', error)
  }
  const pacingStrategy = analyzePacingStrategy(lapSplits, facts)
  return { ...workout, streams: { ...workout.streams, pacingStrategy } }
}

// The copy that counts: links can chain over copies that are hidden themselves.
async function duplicateFields(workoutId: string) {
  const primaryId = await findStoredPrimary(prisma, workoutId)
  return {
    is_duplicate: true,
    duplicate_of: primaryId ?? null,
    ...(!primaryId && { duplicate_note: 'No copy of this session counts at the moment.' })
  }
}

// Absolute where the site address is known, so that a link also works outside the web chat
function workoutPageUrl(workoutId: string) {
  const site = (process.env.NUXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '')
  return `${site}/workouts/${workoutId}`
}

// A zero average is an unmeasured channel, not a figure to quote
function roundMeasured(value: number | null, decimals = 0) {
  return value ? Number(value.toFixed(decimals)) : null
}

// 0 W is a measured recovery: without a power meter the value is null
function roundPower(value: number | null) {
  return value === null ? null : Math.round(value)
}

type ActualInterval = ReturnType<typeof resolveActualIntervals>['intervals'][number]

/** Averages that a lap came without, from the recording, as on the workout page. */
function withRecordedAverages(intervals: ActualInterval[], stream?: Record<string, any> | null) {
  const time = stream?.time
  if (!Array.isArray(time) || time.length === 0) return intervals
  const seconds = sampleCoverageSeconds(time)
  const readings = {
    watts: hasReadings(stream!.watts) ? stream!.watts : null,
    heartrate: stream!.heartrate,
    velocity: stream!.velocity
  }
  return intervals.map((interval) => {
    const { startIndex, endIndex } = interval
    if (startIndex === null || endIndex === null || endIndex < startIndex) return interval
    const [filled] = withStreamAverages(
      [{ start_index: startIndex, end_index: endIndex } as Interval],
      readings,
      seconds
    )
    return {
      ...interval,
      avgPower: interval.avgPower ?? filled!.avg_power ?? null,
      avgHr: interval.avgHr ?? filled!.avg_heartrate ?? null,
      avgSpeed: interval.avgSpeed ?? filled!.avg_pace ?? null
    }
  })
}

// The same interval set the workout analysis uses, so chat and analysis agree on each rep
async function resolveDetailIntervals(loadSettings: LoadSettings, workout: Record<string, any>) {
  try {
    const sportSettings = await loadSettings()
    const refs = resolveIntervalRefs(workout, sportSettings)
    const { intervals: actual, source } = resolveActualIntervals(
      workout,
      workout.plannedWorkout,
      refs
    )
    let workRep = 0

    return {
      intervals: withRecordedAverages(actual, workout.streams).map((interval, index) => ({
        index: index + 1,
        // A steady block is not a repetition
        workRep:
          interval.classification === 'work' && interval.type !== 'STEADY' ? ++workRep : null,
        type: interval.type,
        classification: interval.classification,
        startIndex: interval.startIndex,
        endIndex: interval.endIndex,
        durationSec: interval.durationSeconds,
        avgPower: roundPower(interval.avgPower),
        avgHr: roundMeasured(interval.avgHr),
        avgSpeed: roundMeasured(interval.avgSpeed, 2),
        intensityFactor: interval.intensity === null ? null : Number(interval.intensity.toFixed(2))
      })),
      intervalsSource: source
    }
  } catch (error) {
    console.error('get_workout_details interval resolution failed', error)
    return { intervals: [], intervalsSource: 'none' as const }
  }
}

const workoutChanged =
  'This workout changed. Nothing was saved. Read the workout again and ask the athlete before retrying.'
const fixedWorkoutDate =
  'Use resolve_temporal_reference first and pass YYYY-MM-DD for a completed workout.'
/**
 * The latest day of a month and day without a year. Resolved when the tool is called, so that the
 * approval shows the year and a later approval saves that day.
 */
function withYear(input: string, timezone: string) {
  const value = input.trim()
  if (/^\d{2}-\d{2}$/.test(value)) {
    const today = getUserLocalDate(timezone)
    // A leap day can be eight years back across a century.
    for (let back = 0; back <= 8; back++) {
      const candidate = String(today.getUTCFullYear() - back) + '-' + value
      const day = parseCalendarDate(candidate)
      if (day && day <= today) return candidate
    }
  }
  return value
}
function completedWorkoutInstant(input: string, timezone: string) {
  const date = withYear(input, timezone)
  return parseIsoDateOrTimestamp(date) ? parseWorkoutInstant(date, timezone) : new Date(Number.NaN)
}

/** An activity of the day, such as an import, that a hand-logged entry would count a second time. */
async function findSimilarActivity(
  userId: string,
  timezone: string,
  entry: { type?: string; date: Date; durationSec: number }
) {
  const day = formatUserDate(entry.date, timezone, 'yyyy-MM-dd')
  const workouts = await workoutRepository.getForUser(userId, {
    startDate: getStartOfLocalDateUTC(timezone, day),
    endDate: getEndOfLocalDateUTC(timezone, day),
    select: {
      id: true,
      title: true,
      type: true,
      durationSec: true,
      source: true,
      plannedWorkoutId: true
    }
  })
  return workouts?.find(({ type, durationSec }) => {
    const longest = Math.max(durationSec, entry.durationSec)
    return (
      Math.abs(durationSec - entry.durationSec) <= longest * 0.2 &&
      deduplicationService.areTypesSimilar(type, entry.type)
    )
  })
}

export const workoutTools = (
  userId: string,
  timezone: string | null | undefined,
  aiSettings: AiSettings,
  mcpContext?: McpToolRuntimeContext
) => workoutToolsForZone(userId, timezone?.trim() || DEFAULT_TIMEZONE, aiSettings, mcpContext)

const workoutToolsForZone = (
  userId: string,
  timezone: string,
  aiSettings: AiSettings,
  mcpContext?: McpToolRuntimeContext
) => ({
  get_recent_workouts: tool({
    description:
      'Recent workouts with duration in seconds, TSS and intensity. "total" counts all matches and "count" only those listed.',
    inputSchema: z.object({
      limit: z
        .number()
        .optional()
        .describe('Maximum number of workouts to list. Default: 5, or 50 when days is given.'),
      type: z
        .string()
        .optional()
        .describe(
          'Filter by sport. Ride, Run, Swim, Walk or Hike include all their kinds; VirtualRide, TrailRun etc. only that kind.'
        ),
      days: z.number().optional().describe('Number of calendar days to cover, today included')
    }),
    execute: async ({ limit: requestedLimit, type, days }) => {
      const limit = requestedLimit ?? (days ? 50 : 5)
      const lastDay = formatDateUTC(getLastBegunDay(timezone))
      const where: any = { date: { lte: getEndOfLocalDateUTC(timezone, lastDay) } }

      if (type) {
        where.AND = [sportSearchFilter(type)]
      }

      if (days) {
        // Today is one of the days.
        where.date.gte = getStartOfDaysAgoUTC(timezone, Math.max(days - 1, 0))
      }

      const [workouts, total] = await Promise.all([
        workoutRepository.getForUser(userId, {
          limit,
          orderBy: { date: 'desc' },
          where,
          select: {
            id: true,
            date: true,
            title: true,
            type: true,
            tags: true,
            durationSec: true,
            ...WORKOUT_LOAD_SELECT,
            intensity: true,
            calories: true,
            rpe: true,
            feel: true
          }
        }),
        workoutRepository.count(userId, { where })
      ])

      return {
        total,
        count: workouts.length,
        workouts: workouts.map((w) => ({
          id: w.id,
          date: formatUserDate(w.date, timezone),
          title: w.title,
          sport: w.source === 'strava' ? w.type : w.type, // Map types if needed
          tags: w.tags,
          duration: w.durationSec,
          duration_unit: 'seconds',
          ...getStressScoreFields(w),
          intensity: w.intensity,
          calories: w.calories,
          rpe: w.rpe,
          feel: w.feel
        }))
      }
    }
  }),

  search_workouts: tool({
    description:
      'Search for specific workouts by title, date, or unique characteristics. Useful for finding a specific session the user is referring to. Duplicate copies of a session are left out unless include_duplicates is set or the workout_id is given; they have `is_duplicate` and `duplicate_of`, the ID of the copy that counts.',
    inputSchema: z.object({
      workout_id: z.string().optional().describe('Specific workout ID if known'),
      title_search: z.string().optional().describe('Partial title match'),
      type: z.string().optional().describe('Sport, as in get_recent_workouts'),
      date: z.string().optional().describe('Specific date (YYYY-MM-DD)'),
      include_duplicates: z
        .boolean()
        .optional()
        .describe('Also list duplicate copies, for example to find which one to delete'),
      limit: z.number().int().positive().max(100).optional(),
      offset: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('Number of matches to skip for the next page'),
      relative_position: z
        .enum(['last', 'prev', 'next'])
        .optional()
        .describe(
          "'prev' or 'next' finds the sessions before or after the workout_id (or the date), nearest first; 'last' the most recent ones. Other filters still apply."
        )
    }),
    execute: async ({
      workout_id,
      title_search,
      type,
      date,
      relative_position,
      include_duplicates,
      limit = relative_position ? 1 : 5,
      offset = 0
    }) => {
      const where: any = {}

      if (workout_id && !relative_position) where.id = workout_id
      if (title_search) where.title = containsText(title_search)
      if (type) where.AND = [sportSearchFilter(type)]
      if (date) {
        if (!parseCalendarDate(date)) return buildInvalidCalendarDateResult('date', date)
        const start = getStartOfLocalDateUTC(timezone, date)
        const end = getEndOfLocalDateUTC(timezone, date)

        if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())) {
          // With a direction, the day is where the search starts from.
          if (relative_position === 'next') where.date = { gt: end }
          else if (relative_position === 'prev') where.date = { lt: start }
          else where.date = { gte: start, lte: end }
        }
      }

      const isForward = relative_position === 'next'
      if (workout_id && (relative_position === 'prev' || isForward)) {
        const anchor = await workoutRepository.getById(workout_id, userId, {
          select: { id: true, date: true }
        })
        if (!anchor) return { error: 'Workout not found' }
        const direction = isForward ? 'gt' : 'lt'
        delete where.date
        where.OR = [
          { date: { [direction]: anchor.date } },
          { date: anchor.date, id: { [direction]: anchor.id } }
        ]
      } else if (isForward && !where.date) {
        return { error: "'next' needs a workout_id or a date to start from." }
      }

      const includeDuplicates =
        include_duplicates || Boolean(workout_id && !relative_position) || undefined

      const [workouts, total] = await Promise.all([
        workoutRepository.getForUser(userId, {
          limit,
          offset,
          where,
          includeDuplicates,
          // The repository lists the newest first
          ...(isForward && { orderBy: [{ date: 'asc' }, { id: 'asc' }] as any }),
          select: {
            id: true,
            date: true,
            title: true,
            type: true,
            tags: true,
            durationSec: true,
            ...WORKOUT_LOAD_SELECT,
            calories: true,
            ...(includeDuplicates && { source: true, isDuplicate: true, duplicateOf: true })
          }
        }),
        workoutRepository.count(userId, { where, includeDuplicates })
      ])

      return {
        count: workouts.length,
        total,
        has_more: offset + workouts.length < total,
        workouts: await Promise.all(
          workouts.map(async (w) => ({
            id: w.id,
            date: formatUserDate(w.date, timezone),
            title: w.title,
            sport: w.type,
            tags: w.tags,
            duration: w.durationSec,
            ...getStressScoreFields(w),
            calories: w.calories,
            ...(includeDuplicates && { source: w.source }),
            ...(w.isDuplicate && (await duplicateFields(w.id)))
          }))
        )
      }
    }
  }),

  get_workout_details: tool({
    description:
      'Get detailed metrics for a specific workout, including summary scores, planned targets, metadata and the executed intervals of a completed workout. Take figures for a part of a session (a rep, a set, a warmup) only from `intervals` (speed in m/s, `workRep` numbers the work reps). If `intervals` is empty or a value is null, say it is unavailable; never substitute a whole-session figure.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the workout to analyze')
    }),
    execute: async ({ workout_id }) => {
      try {
        const workoutRecord = (await workoutRepository.getById(workout_id, userId, {
          select: {
            ...Object.fromEntries(COMPLETED_DETAIL_FIELDS.map((field) => [field, true])),
            date: true,
            ...WORKOUT_LOAD_SELECT,
            rawJson: true,
            isDuplicate: true,
            duplicateOf: true,
            duplicates: { select: { id: true, source: true, title: true } },
            // Thresholds that the sport settings don't have, as on the workout page
            user: { select: { ftp: true, lthr: true, maxHr: true } },
            plannedWorkout: {
              select: {
                ...Object.fromEntries(PLANNED_DETAIL_FIELDS.map((field) => [field, true])),
                date: true
              }
            }
          } as any
        })) as any

        if (!workoutRecord) {
          const canReadPlanned = !mcpContext || mcpContext.scopes.has('planning:read')
          if (!canReadPlanned) return { error: 'Workout not found' }

          const planned = await prisma.plannedWorkout.findFirst({
            where: { id: workout_id, userId },
            select: {
              ...Object.fromEntries(PLANNED_DETAIL_FIELDS.map((field) => [field, true])),
              date: true,
              trainingWeek: {
                select: Object.fromEntries(TRAINING_WEEK_FIELDS.map((field) => [field, true]))
              }
            } as any
          })

          if (!planned) return { error: 'Workout not found' }

          return { ...toPlannedDetails(planned), isPlanned: true }
        }

        const { workout: withPlan } = await withPlanOfLeg(workoutRecord, { explained: true })
        const workout = await attachStreamToWorkout(withPlan)
        const loadSettings = settingsForWorkout(userId, workout.type || '')

        const details: Record<string, any> = toCompletedDetails(
          await withCurrentPacing(loadSettings, await withCurrentZoneTimes(loadSettings, workout)),
          timezone
        )
        const { streams } = workout as any
        if (details.decoupling == null && streams?.watts && streams?.heartrate) {
          details.decoupling = resolveDecoupling(null, streams, await loadSettings())
        }

        return {
          ...details,
          ...(await resolveDetailIntervals(loadSettings, workout)),
          ...(workoutRecord.isDuplicate && (await duplicateFields(workout_id))),
          ...(workoutRecord.duplicates?.length && { duplicates: workoutRecord.duplicates })
        }
      } catch (error: any) {
        console.error('get_workout_details primary fetch failed', {
          workoutId: workout_id,
          userId,
          error: error?.message || error
        })

        const fallbackWorkout = await prisma.workout.findFirst({
          where: { id: workout_id, userId },
          select: {
            id: true,
            userId: true,
            date: true,
            title: true,
            type: true,
            tags: true,
            durationSec: true,
            ...WORKOUT_LOAD_SELECT,
            intensity: true,
            calories: true,
            rpe: true,
            feel: true,
            notes: true,
            description: true,
            plannedWorkoutId: true,
            plannedWorkout: {
              select: {
                id: true,
                title: true,
                description: true,
                durationSec: true,
                tss: true,
                structuredWorkout: true
              }
            }
          }
        })

        if (fallbackWorkout) {
          // CW-379: the degraded path used to select the `streams` relation
          // directly, which reads the legacy V1 table only -- so the coach lost
          // pace/zone context for V2-only athletes exactly when the primary
          // path had already failed. Same repository the primary path uses, so
          // both paths see the same generations of stream data.
          const withStreams = await withCurrentPacing(
            settingsForWorkout(userId, fallbackWorkout.type || ''),
            await attachStreamToWorkout(fallbackWorkout)
          )
          // The degraded select has no provider laps, so no interval set is claimed here
          return {
            ...toCompletedDetails(withStreams, timezone),
            intervals: [],
            intervalsSource: 'none' as const,
            degraded: true
          }
        }

        const canReadPlanned = !mcpContext || mcpContext.scopes.has('planning:read')
        if (!canReadPlanned) return { error: 'Workout not found' }

        const planned = await prisma.plannedWorkout.findFirst({
          where: { id: workout_id, userId },
          include: { trainingWeek: true }
        })

        if (!planned) return { error: 'Workout not found' }

        return { ...toPlannedDetails(planned), isPlanned: true, degraded: true }
      }
    }
  }),

  get_workout_analysis: tool({
    description:
      'Get the deep AI-generated analysis and performance scores for a specific workout. Use this when the user asks "how did I do?" or "show me the analysis for this workout".',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the workout to get analysis for')
    }),
    execute: async ({ workout_id }) => {
      const workout = await workoutRepository.getById(workout_id, userId, {
        select: {
          id: true,
          title: true,
          date: true,
          aiAnalysis: true,
          aiAnalysisJson: true,
          aiAnalysisStatus: true,
          updatedAt: true,
          overallScore: true,
          technicalScore: true,
          effortScore: true,
          pacingScore: true,
          executionScore: true,
          overallQualityExplanation: true,
          technicalExecutionExplanation: true,
          effortManagementExplanation: true,
          pacingStrategyExplanation: true,
          executionConsistencyExplanation: true
        } as any
      })

      if (!workout) return { error: 'Workout not found' }

      const {
        aiAnalysis,
        updatedAt,
        overallQualityExplanation,
        technicalExecutionExplanation,
        effortManagementExplanation,
        pacingStrategyExplanation,
        executionConsistencyExplanation,
        ...coreAnalysisResult
      } = workout
      const hasStructuredAnalysis =
        workout.aiAnalysisJson !== null &&
        typeof workout.aiAnalysisJson === 'object' &&
        !Array.isArray(workout.aiAnalysisJson)
      const analysisResult = hasStructuredAnalysis
        ? coreAnalysisResult
        : {
            ...coreAnalysisResult,
            overallQualityExplanation,
            technicalExecutionExplanation,
            effortManagementExplanation,
            pacingStrategyExplanation,
            executionConsistencyExplanation
          }

      let queueResult: Awaited<ReturnType<typeof enqueueWorkoutAnalysis>> | undefined
      const status = workout.aiAnalysisStatus
      const quotaSkipped = status === 'QUOTA_EXCEEDED'
      const isOutdated = isAnalysisOutdated(workout)
      // Edited during its first analysis, which was then dropped.
      const wasDropped = isOutdated && !aiAnalysis && !hasStructuredAnalysis
      const isRunning = isAnalysisInProgress(status, updatedAt)
      const isInterrupted = (status === 'PENDING' || status === 'PROCESSING') && !isRunning
      const canTriggerAsyncAi =
        !mcpContext ||
        (mcpContext.enabledPhases.has('async') && mcpContext.scopes.has('ai:generate'))

      const needsQueue =
        !status ||
        status === 'NOT_STARTED' ||
        status === 'FAILED' ||
        quotaSkipped ||
        wasDropped ||
        isInterrupted

      if (needsQueue && !canTriggerAsyncAi) {
        return {
          ...analysisResult,
          ...(hasStructuredAnalysis ? {} : { aiAnalysis }),
          date: formatUserDate(workout.date, timezone),
          analysis_queued: false,
          ...(isOutdated && !wasDropped ? { outdated: true } : {}),
          message:
            'Deep analysis is not available yet and was not started because AI generation is not enabled for this connection.'
        }
      }

      if (quotaSkipped) {
        const quota = await getQuotaStatus(userId, 'workout_analysis')
        if (quota && !quota.allowed) {
          const reset = quota.resetsAt
            ? ` It resets on ${formatUserDate(new Date(quota.resetsAt), timezone, 'yyyy-MM-dd HH:mm')} (${timezone}).`
            : ''
          return {
            ...analysisResult,
            ...(hasStructuredAnalysis ? {} : { aiAnalysis }),
            date: formatUserDate(workout.date, timezone),
            analysis_queued: false,
            message: `Deep analysis was not queued because the workout analysis quota is used up.${reset} Tell the athlete this and summarize the available metrics.`
          }
        }
      }

      if (needsQueue) {
        try {
          queueResult = await enqueueWorkoutAnalysis({
            workoutId: workout_id,
            userId,
            currentStatus: status,
            updatedAt,
            source: 'MANUAL',
            allowReanalysis: quotaSkipped || wasDropped
          })
        } catch (error: any) {
          return {
            ...analysisResult,
            ...(hasStructuredAnalysis ? {} : { aiAnalysis }),
            date: formatUserDate(workout.date, timezone),
            message: `Deep analysis is not ready and could not be queued automatically (${error?.message || 'unknown error'}).`
          }
        }
      }

      if (isRunning) {
        return {
          ...analysisResult,
          ...(hasStructuredAnalysis ? {} : { aiAnalysis }),
          date: formatUserDate(workout.date, timezone),
          analysis_in_progress: true,
          ...(isOutdated ? { outdated: true } : {}),
          message: isOutdated
            ? 'The workout was edited after this analysis, so it describes the old values. A new one is being made now. Say so, take the current numbers from get_workout_details, and tell the athlete to ask again shortly. Nothing has to be started.'
            : 'An analysis of this workout is being made now. Say so and tell the athlete to ask again shortly. Nothing has to be started.'
        }
      }

      return {
        ...analysisResult,
        ...(queueResult ? { aiAnalysisStatus: queueResult.status } : {}),
        ...(hasStructuredAnalysis ? {} : { aiAnalysis }),
        date: formatUserDate(workout.date, timezone),
        ...(queueResult?.queued
          ? {
              analysis_queued: true,
              analysis_run_id: queueResult.runId,
              ...(isOutdated && !wasDropped ? { outdated: true } : {}),
              message:
                isOutdated && !wasDropped
                  ? 'The workout was edited after this analysis, so it describes the old values. A new one has been queued. Say so, take the current numbers from get_workout_details, and tell the athlete to ask again shortly for the full breakdown.'
                  : 'Deep analysis was missing, so it has been queued. Summarize the available metrics now and tell the athlete to ask again shortly for the full breakdown.'
            }
          : isOutdated && !queueResult
            ? {
                outdated: true,
                message: `The workout was edited after this analysis, so it describes the old values. Say so and take the current numbers from get_workout_details. A new analysis cannot be started from chat: link the athlete to the workout page to start one: ${workoutPageUrl(workout_id)}`
              }
            : {})
      }
    }
  }),

  analyze_activity: tool({
    description:
      'Force a deep AI analysis of a specific completed activity. Use this when the user asks for a more detailed breakdown or if the initial analysis was missing details. This runs asynchronously and does not provide autonomous completion updates; do not claim you will proactively notify the user when it finishes.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the workout to analyze')
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ workout_id }) => {
      const workout = await workoutRepository.getById(workout_id, userId)
      if (!workout) return refuseWrite({ error: 'Workout not found' })

      try {
        const result = await enqueueWorkoutAnalysis({
          workoutId: workout_id,
          userId,
          currentStatus: workout.aiAnalysisStatus,
          updatedAt: workout.updatedAt,
          source: 'MANUAL',
          allowReanalysis: true
        })
        return {
          success: true,
          message: result.queued
            ? 'Workout re-analysis has been queued for processing.'
            : `Workout analysis is already ${result.status.toLowerCase()}.`,
          job_type: 'workout_analysis',
          job_id: workout_id,
          run_id: result.runId,
          queued: result.queued
        }
      } catch (e: any) {
        return { error: `Failed to trigger analysis: ${e.message}` }
      }
    }
  }),

  update_workout_notes: tool({
    description:
      'Update the personal notes/memos for a specific workout. Defaults to APPEND mode to preserve existing notes. Use REPLACE only when explicitly requested by the user.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the workout to update notes for'),
      current_notes: z
        .string()
        .optional()
        .describe('For REPLACE pass the notes or planned description you read, or "" if empty.'),
      notes: z.string().describe('The notes content to add or set (Markdown supported)'),
      mode: z
        .enum(['APPEND', 'REPLACE'])
        .optional()
        .describe('APPEND (default) adds to existing notes. REPLACE overwrites all existing notes.')
    }),
    needsApproval: async () => true,
    execute: async ({ workout_id, notes, current_notes, mode = 'APPEND' }, options) => {
      const { refuseIfChanged } = (options?.context || {}) as Partial<ChatToolExecutionContext>
      const stale = (value?: string | null) =>
        mode === 'REPLACE' &&
        current_notes !== undefined &&
        noteText(current_notes) !== noteText(value)
      const success = { success: true, message: `Workout notes update prepared (${mode}).` }
      const unchanged = {
        success: true,
        added: false,
        message: SERVER_MESSAGES.chat_note_unchanged
      }
      const merge = (previous?: string | null) => {
        const value = notes.trim()
        const text = previous?.trim()
        if (mode !== 'APPEND' || !text) return value
        if (!value || text === value || text.endsWith(`\n\n${value}`)) return previous!
        return `${text}\n\n${value}`
      }
      // Compare the exact text we read. A concurrent edit makes Prisma reject the update.
      for (let attempt = 0; ; attempt++) {
        try {
          const workout = await workoutRepository.getById(workout_id, userId)
          if (workout) {
            if (stale(workout.notes)) return refuseWrite({ error: workoutChanged })
            const refusal = refuseIfChanged?.(workout)
            if (refusal) return refuseWrite(refusal)
            const nextNotes = merge(workout.notes)
            if (nextNotes === workout.notes) return unchanged
            const updated = await workoutRepository.update(
              workout_id,
              {
                notes: nextNotes,
                ...(noteText(nextNotes) === noteText(workout.notes)
                  ? {}
                  : { notesUpdatedAt: new Date() })
              },
              { notes: workout.notes }
            )
            // An analysis can have finished between the read and the write
            const aiAnalyzedAt = updated?.aiAnalyzedAt ?? workout.aiAnalyzedAt
            if (replacesAnalyzedNote({ ...workout, aiAnalyzedAt }, nextNotes)) {
              await workoutRepository
                .markAnalysisOutdated(workout_id, ['COMPLETED'])
                .catch((err) => console.error('Failed to mark the analysis outdated:', err))
            }
          } else {
            const canWritePlanned = !mcpContext || mcpContext.scopes.has('planning:write')
            const plan = canWritePlanned
              ? await plannedWorkoutRepository.getById(workout_id, userId)
              : null
            if (!plan) return refuseWrite({ error: 'Workout not found' })
            // Like the workout editor: the session becomes the athlete's, and its race and
            // published event follow.
            if (stale(plan.description)) return refuseWrite({ error: workoutChanged })
            const refusal = refuseIfChanged?.(plan)
            if (refusal) return refuseWrite(refusal)
            const description = merge(plan.description)
            if (description === plan.description) return unchanged
            await updatePlannedWorkoutForUser(
              userId,
              workout_id,
              { description },
              {
                publishLocal: false,
                returnPendingOnSyncError: true,
                expectedDescription: plan.description
              }
            )
          }
          return success
        } catch (e: any) {
          if (e.code === 'P2025') {
            if (mode === 'APPEND' && attempt < 2) continue
            return refuseWrite({ error: workoutChanged })
          }
          return { error: `Failed to update notes: ${e.message}` }
        }
      }
    }
  }),

  update_workout: tool({
    description:
      'Update a completed workout metadata (rename/date/description/metrics). Use update_workout_tags for tag changes.',
    // Strict: a misnamed field such as duration_minutes would be dropped, and the rest saved
    inputSchema: z
      .object({
        workout_id: z.string().describe('The ID of the workout to update'),
        title: z.string().optional().describe('New workout title'),
        type: z.string().optional().describe('New workout type/sport'),
        date: z
          .string()
          .transform((value) => withYear(value, timezone))
          .optional()
          .describe(
            'New workout date (ISO or latest MM-DD). Resolve relative words before approval.'
          ),
        description: z
          .string()
          .nullable()
          .optional()
          .describe('Workout description. Use null to clear.'),
        duration_seconds: z.number().min(0).optional().describe('Duration in seconds'),
        distance_meters: z.number().min(0).nullable().optional().describe('Distance in meters'),
        training_load: z.number().min(0).nullable().optional().describe('Training load value'),
        tss: z.number().min(0).nullable().optional().describe('Training Stress Score'),
        rpe: z
          .number()
          .int()
          .min(1)
          .max(10)
          .optional()
          .describe('Rate of perceived exertion (1-10)'),
        feel: z
          .number()
          .int()
          .min(1)
          .max(5)
          .optional()
          .describe('How the athlete felt: 1 = very weak, 5 = very strong')
      })
      .strict(),
    needsApproval: async () => true,
    execute: async ({
      workout_id,
      title,
      type,
      date,
      description,
      duration_seconds,
      distance_meters,
      training_load,
      tss,
      rpe,
      feel
    }) => {
      const workout = await workoutRepository.getById(workout_id, userId)
      if (!workout) {
        return refuseWrite({
          error:
            'Completed workout not found. Planned workouts must be changed with the planned-workout tools.'
        })
      }

      try {
        const extra: Record<string, any> = {}
        if (rpe !== undefined) extra.rpe = rpe
        // Approvals prepared while this tool asked for 1 to 10 can still hold a higher number.
        if (feel !== undefined) extra.feel = feel > 5 ? Math.round(feel / 2) : feel

        const parsedDate = date === undefined ? undefined : completedWorkoutInstant(date, timezone)
        if (parsedDate && Number.isNaN(parsedDate.getTime())) {
          return refuseWrite({ error: fixedWorkoutDate })
        }

        if (parsedDate && isFutureWorkoutDay(parsedDate, timezone))
          return refuseWrite({ error: SERVER_MESSAGES.workout_future_day })
        const edit = {
          title,
          type,
          date: parsedDate,
          description,
          durationSec: duration_seconds,
          distanceMeters: distance_meters,
          trainingLoad: training_load,
          // The app shows one load and prefers the TSS, so a load given alone is both.
          tss: tss === undefined ? training_load : tss
        }
        if (Object.values({ ...edit, ...extra }).every((value) => value === undefined)) {
          return refuseWrite({ error: 'No fields provided to update.' })
        }

        const valueError = workoutValueError(edit, workout)
        if (valueError) return { error: valueError }

        const updatedWorkout = await editWorkout(userId, workout, edit, extra)

        return {
          success: true,
          message:
            'Completed workout updated locally. Intervals.icu activity metrics are not changed by this action.',
          entity_type: 'completed_workout',
          sync_scope: 'local_only',
          workout: {
            id: updatedWorkout.id,
            title: updatedWorkout.title,
            type: updatedWorkout.type,
            date: formatUserDate(updatedWorkout.date, timezone),
            duration: updatedWorkout.durationSec,
            ...getStressScoreFields(updatedWorkout),
            rpe: updatedWorkout.rpe,
            feel: updatedWorkout.feel,
            session_rpe: updatedWorkout.sessionRpe
          },
          ...(updatedWorkout.aiAnalysisStatus === 'OUTDATED' && {
            analysis_outdated: true,
            analysis_note: `The stored analysis describes the values before this change. A new one cannot be started from chat: link the athlete to the workout page to start it: ${workoutPageUrl(workout_id)}`
          })
        }
      } catch (e: any) {
        return { error: `Failed to update workout: ${e.message}` }
      }
    }
  }),

  update_workout_tags: tool({
    description:
      'Update local tags for a completed workout. Intervals-imported tags prefixed with icu: are read-only and cannot be changed manually.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the workout to update tags for'),
      add_tags: z.array(z.string()).optional().describe('Local tags to add'),
      remove_tags: z.array(z.string()).optional().describe('Tags to remove'),
      current_local_tags: z
        .array(z.string())
        .optional()
        .describe('For set_local_tags or clear_local pass the local tags you read, or [] if none.'),
      set_local_tags: z
        .array(z.string())
        .optional()
        .describe('Replace the local tag set while preserving icu: source tags'),
      clear_local: z
        .boolean()
        .optional()
        .describe('Remove all local tags while preserving icu: tags')
    }),
    needsApproval: async () => true,
    execute: async (
      { workout_id, add_tags, remove_tags, set_local_tags, clear_local, current_local_tags },
      options
    ) => {
      const { refuseIfChanged } = (options?.context || {}) as Partial<ChatToolExecutionContext>
      if (
        hasProtectedIntervalsTags(add_tags) ||
        hasProtectedIntervalsTags(remove_tags) ||
        hasProtectedIntervalsTags(set_local_tags)
      ) {
        return refuseWrite({
          error: 'Intervals tags are read-only. Only local tags can be edited.'
        })
      }

      if (!add_tags?.length && !remove_tags?.length && !set_local_tags && !clear_local) {
        return refuseWrite({
          error:
            'No tag change given. Nothing was saved. Pass add_tags, remove_tags, set_local_tags or clear_local.'
        })
      }

      const workout = await workoutRepository.getById(workout_id, userId)
      if (!workout) return refuseWrite({ error: 'Workout not found' })

      const replacesLocalTags = Boolean(clear_local) || set_local_tags !== undefined
      let isStale = false
      try {
        // Merged with the stored tags under the lock: the workout page can have changed them since.
        const updatedWorkout = await editWorkout(userId, workout, {}, {}, (stored) => {
          const storedTags = (stored.tags as string[]) || []
          // The tags the athlete approved to replace, or without them the ones read just now.
          const seen = normalizeTagList(current_local_tags ?? workout.tags, 'local')
          isStale =
            replacesLocalTags &&
            (normalizeTagList(storedTags, 'local').join('\n') !== seen.join('\n') ||
              Boolean(refuseIfChanged?.(stored)))
          if (isStale) throw new Error(workoutChanged)

          return {
            tags: mergeWorkoutTags(storedTags, {
              addLocalTags: add_tags,
              removeTags: remove_tags,
              setLocalTags: clear_local ? [] : set_local_tags
            })
          }
        })

        return {
          success: true,
          message: 'Workout tag update prepared successfully.',
          workout: {
            id: updatedWorkout.id,
            title: updatedWorkout.title,
            tags: updatedWorkout.tags
          }
        }
      } catch (error) {
        if (isStale) return refuseWrite({ error: workoutChanged })
        throw error
      }
    }
  }),

  create_manual_workout: tool({
    description: 'Log a completed workout manually when it was not imported from a device or app.',
    inputSchema: z.object({
      title: z.string().describe('Workout title'),
      date: z
        .string()
        .transform((value) => withYear(value, timezone))
        .describe('Workout date (ISO or latest MM-DD). Resolve relative words before approval.'),
      duration_seconds: z.number().int().positive().describe('Duration in seconds'),
      type: z.string().optional().describe('Sport type (Ride, Run, Swim, WeightTraining, etc.)'),
      description: z.string().optional().describe('Optional workout description'),
      distance_meters: z.number().min(0).optional().describe('Distance in meters'),
      tss: z.number().min(0).optional().describe('Training Stress Score'),
      rpe: z.number().int().min(1).max(10).optional().describe('Rate of perceived exertion (1-10)'),
      planned_workout_id: z
        .string()
        .optional()
        .describe('Optional planned workout ID to mark as completed'),
      allow_similar: z
        .boolean()
        .optional()
        .describe(
          'Only after this tool named a similar activity and the athlete said this is another one.'
        )
    }),
    needsApproval: async () => true,
    execute: async (args, options) => {
      const {
        title,
        date,
        duration_seconds,
        description,
        distance_meters,
        tss,
        rpe,
        planned_workout_id,
        allow_similar
      } = args
      const type = args.type?.trim() && getCanonicalActivityType(args.type.trim())
      const { lineageId } = (options?.context || {}) as Partial<ChatToolExecutionContext>
      const externalId = lineageId
        ? `manual-chat-${hashToolArgs(
            buildToolIdempotencyKey(lineageId, 'create_manual_workout', hashToolArgs(args))
          ).slice(0, 24)}`
        : `manual-${randomUUID()}`
      // A repeated turn gets the entry that the first one saved
      const readSaved = async () =>
        lineageId
          ? await prisma.workout.findUnique({
              where: { userId_source_externalId: { userId, source: 'manual', externalId } }
            })
          : null
      const describeSaved = (workout: Workout, load = getStressScoreFields(workout)) => ({
        success: true,
        message: 'Manual workout logged successfully.',
        workout: {
          id: workout.id,
          title: workout.title,
          type: workout.type,
          date: formatUserDate(workout.date, timezone),
          duration_seconds: workout.durationSec,
          ...load,
          rpe: workout.rpe
        }
      })

      const parsedDate = completedWorkoutInstant(date, timezone)
      if (Number.isNaN(parsedDate.getTime())) {
        return refuseWrite({ error: fixedWorkoutDate })
      }

      const valueError = workoutValueError({
        type,
        durationSec: duration_seconds,
        distanceMeters: distance_meters,
        tss
      })
      if (valueError) return refuseWrite({ error: valueError })
      if (!planned_workout_id && isFutureWorkoutDay(parsedDate, timezone)) {
        return refuseWrite({ error: 'A workout cannot be logged for a future day.' })
      }

      try {
        const saved = await readSaved()
        if (saved) return describeSaved(saved)

        let knownTimezone: string | null = timezone
        const checkPlan = (plan: { date: Date }) =>
          assertLoggedOnPlanDay({ date: parsedDate, entered: date }, plan, knownTimezone)
        assertNotOnFutureDay({ date: getUserLocalDate(timezone, parsedDate) }, timezone)
        if (planned_workout_id) {
          const planned = await prisma.plannedWorkout.findFirst({
            where: { id: planned_workout_id, userId },
            select: { id: true, date: true }
          })
          if (!planned) {
            return refuseWrite({ error: 'Planned workout not found.' })
          }
          assertNotOnFutureDay(planned, timezone)
          knownTimezone = await getKnownTimezone(userId, timezone)
          checkPlan(planned)
        }

        const similar =
          !allow_similar &&
          (await findSimilarActivity(userId, timezone, {
            type,
            date: parsedDate,
            durationSec: duration_seconds
          }))
        if (similar) {
          return refuseWrite({
            error: `"${similar.title}" of that day is already saved with about the same duration. Nothing was logged. Show it to the athlete and ask whether this is another activity. Only then call the tool again with allow_similar.`,
            similar_workout: {
              id: similar.id,
              title: similar.title,
              type: similar.type,
              duration_seconds: similar.durationSec,
              source: similar.source,
              planned_workout_id: similar.plannedWorkoutId
            }
          })
        }

        const data = {
          userId,
          externalId,
          source: 'manual',
          title,
          description: description || null,
          type: type || 'Activity',
          date: parsedDate,
          durationSec: duration_seconds,
          // As on the workout page, 0 is no distance
          distanceMeters: distance_meters || null,
          tss: tss ?? null,
          rpe: rpe ?? null,
          sessionRpe: getSessionRpe(rpe, duration_seconds),
          plannedWorkoutId: planned_workout_id || null
        }
        const workout = await workoutRepository.create(data, { completePlanned: true, checkPlan })

        let load = getStressScoreFields(workout)
        try {
          await calculateWorkoutStress(workout.id, userId)
        } catch (error) {
          console.error('Error calculating workout stress metrics:', error)
        }
        if (workout.tss == null) {
          try {
            const calculated = await workoutRepository.getById(workout.id, userId, {
              select: WORKOUT_LOAD_SELECT
            })
            if (calculated) load = getStressScoreFields(calculated)
          } catch (error) {
            console.error('Failed to read the saved workout load:', error)
          }
        }

        try {
          if (await isNutritionTrackingEnabled(userId)) {
            await metabolicService.refreshFuelingPlanForWorkout(userId, workout.date)
          }
        } catch (err) {
          console.error('[ManualWorkoutCreate] Failed to trigger regeneration:', err)
        }

        return describeSaved(workout, load)
      } catch (e: any) {
        const saved = e?.code === 'P2002' ? await readSaved() : null
        if (saved) return describeSaved(saved)
        if (e?.statusCode < 500) return refuseWrite({ error: e.message })
        return { error: `Failed to create manual workout: ${e.message}` }
      }
    }
  }),

  update_workout_plan_link: tool({
    description:
      'Link a completed workout to the planned session of the same day that it fulfils, which completes the session, or unlink it, which opens the session again. A workout that is linked to another session leaves that one.',
    inputSchema: z
      .object({
        workout_id: z.string().describe('The ID of the completed workout'),
        workout_title: z.string().describe(`Its title, shown to the athlete: ${SHOWN_TITLE}`),
        planned_workout_id: z
          .string()
          .nullable()
          .describe('The ID of the planned session to link. null unlinks the workout.'),
        planned_workout_title: z
          .string()
          .describe(
            `Title of the planned session, shown to the athlete: ${SHOWN_TITLE}. To unlink, the one it is linked to now.`
          )
      })
      .strict(),
    needsApproval: async () => true,
    execute: async (
      { workout_id, workout_title, planned_workout_id, planned_workout_title },
      options
    ) => {
      const { refuseIfChanged } = (options?.context || {}) as Partial<ChatToolExecutionContext>
      const assertCurrent = (link: {
        workout: Workout
        plannedWorkout: { title: string } | null
      }) => {
        const refusal = refuseIfChanged?.(link)
        if (refusal) throw createError({ statusCode: 409, message: refusal.error })
        // A hidden copy would pass the link on to the activity it belongs to, which nobody named
        if (link.workout.isDuplicate) {
          throw createError({
            statusCode: 409,
            message: `This is a hidden copy of the workout ${link.workout.duplicateOf}. Nothing was changed. Use that one.`
          })
        }
        assertSameTitle(link.workout.title, workout_title)
        if (link.plannedWorkout) assertSameTitle(link.plannedWorkout.title, planned_workout_title)
      }
      try {
        if (planned_workout_id !== null) {
          // An empty ID is a session that was not found, not the wish to unlink
          if (!planned_workout_id.trim()) {
            return refuseWrite({
              success: false,
              error:
                'planned_workout_id is empty. Nothing was changed. Look up the ID of the planned session, or pass null to unlink the workout.'
            })
          }
          await linkWorkoutForUser(userId, workout_id, planned_workout_id, {}, assertCurrent)
        } else {
          const workout = await workoutRepository.getById(workout_id, userId)
          if (!workout) return refuseWrite({ success: false, error: 'Workout not found' })
          assertCurrent({ workout, plannedWorkout: null })
          const planId = workout.plannedWorkoutId
          if (!planId) {
            return refuseWrite({
              success: false,
              error: 'This workout is not linked to a planned session. Nothing was changed.'
            })
          }
          const plan = await plannedWorkoutRepository.getById(planId, userId, {
            select: { title: true }
          })
          if (plan) assertSameTitle(plan.title, planned_workout_title)
          await unlinkWorkoutForUser(userId, workout_id, planId, assertCurrent)
        }
        return {
          success: true,
          message: planned_workout_id
            ? 'The workout is linked to the planned session, which is completed now.'
            : 'The workout is not linked to a planned session any more.'
        }
      } catch (e: any) {
        const failure = { success: false, error: e.message || 'Failed to change the link.' }
        return e.statusCode < 500 ? refuseWrite(failure) : failure
      }
    }
  }),

  get_workout_streams: tool({
    description:
      'Sampled stream data (heart rate, power, cadence) is not available here: this only returns a link to the workout page, which has the graphs. Use get_workout_details for summary metrics and intervals.',
    inputSchema: z.object({
      workout_id: z.string(),
      include_streams: z
        .array(z.string())
        .optional()
        .describe('List of streams: "watts", "heartrate", "cadence"'),
      sample_rate: z.number().optional().describe('Sample every N seconds (default 1)')
    }),
    execute: async ({ workout_id }) => {
      return {
        success: false,
        message: `Sampled stream data is not available here. Use get_workout_details for summary metrics and intervals, and link the athlete to the workout page for the graphs: ${workoutPageUrl(workout_id)}`
      }
    }
  })
})
