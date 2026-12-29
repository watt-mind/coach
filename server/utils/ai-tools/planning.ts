import { SERVER_MESSAGES } from '../../../shared/server-messages'
import { cutAtCharacters } from '../../../shared/truncate-text'
import {
  applyStrengthSummaryPatch,
  flattenStrengthBlocksToExercises,
  normalizeStructuredStrengthWorkout
} from '../strength-exercise-library'
import { parseEventStartTime, invalidStartTime } from '../event-schedule'
import { athleteTakeoverFields } from '../planned-workout-takeover'
import { COMPLETION_FIELDS } from '../published-event-removal'
import { PUBLISHED_EVENT_TARGETS } from '../published-event'
import { refuseWrite } from './write-refusal'
import type { Prisma } from '@prisma/client'
import { tool } from 'ai'
import { createError } from 'h3'
import { z } from 'zod/v3'
import { prisma } from '../../utils/db'
import { NOT_TEMPLATE_WHERE } from '../planned-sessions'
import { completionField, readCurrentPlan, readLiveWeek, sessionStatus } from '../plans/live-week'
import { describePlanOfDay } from '../plans/plan-of-day'
import { MAX_WEEKLY_HOURS, MAX_WEEKLY_TSS } from '../../../shared/goal-checks'
import { WORKOUT_LIMITS } from '../../../shared/workout-limits'
import { withIndoorFtp } from '../../../shared/indoor-ftp'
import { getDefaultWorkoutStartTime } from '../../utils/default-start-time'
import { pickStartTimeForDay } from '../start-time-slots'
import {
  refreshCompletedDays,
  refreshReopenedPlanDay,
  refreshStoredFuelingPlans
} from '../nutrition/refresh-stored-fueling'
import { GOAL_MESSAGES } from '../goal-errors'
import { weekFocus } from '../../../app/utils/week-focus'
import { TRAINING_BLOCK_FOCUSES } from '../../../app/utils/training-constants'
import {
  syncPlannedWorkoutToIntervals,
  autoUploadPlannedWorkoutToIntervalsIfEnabled
} from '../../utils/intervals-sync'
import { plannedWorkoutRepository } from '../repositories/plannedWorkoutRepository'
import { workoutRepository } from '../repositories/workoutRepository'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { trainingPlanRepository } from '../repositories/trainingPlanRepository'
import { trainingWeekRepository } from '../repositories/trainingWeekRepository'
import { recalculateStressAfterDate } from '../calculate-workout-stress'
import { metabolicService } from '../services/metabolicService'
import { planService } from '../services/planService'
import { hasPlanEnded } from '../plans/ended-plan'
import { outdatedTssTarget, scaleTssTargetToVolume } from '../plans/week-targets'
import { sessionLoadWarning, weekTargetWarning, type AddedLoads } from '../plans/load-warning'
import { recoveryTargets, saveWeekOff } from '../plans/change-week'
import { isSameTrainingWeek, TRAINING_WEEK_IDENTITY } from '../plans/week-identity'
import { completeWeekFocus } from '../plans/complete-week-focus'
import { isRestWeek } from '../../../shared/rest-week'
import type { AiSettings } from '../ai-user-settings'
import type { McpToolRuntimeContext } from '../mcp/types'
import { labelTargetUnits, readStepLengthNames, readTarget } from './step-target-units'
import { withOneSpelling } from '../../../shared/planned-step-scaling'
import { matchesSplit } from '../../../shared/planned-step-distance'
import { listRepeatedLeafSteps } from '../../../shared/planned-step-traversal'
import {
  getUserLocalDate,
  formatUserDate,
  formatDateUTC,
  parseCalendarDate,
  buildInvalidCalendarDateResult
} from '../../utils/date'
import { checkQuota, isQuotaExceededError } from '../../utils/quotas/engine'
import {
  resolveWorkoutTargeting,
  type WorkoutTargetingOverride
} from '../../../trigger/utils/workout-targeting'
import { enteredLoadMark, markHandSetLoad } from '../template-load'
import { buildToolIdempotencyKey, hashToolArgs, type ChatToolExecutionContext } from '../chat/turns'
import {
  normalizeStructuredWorkoutForPersistence,
  hasRenderableStructure
} from '../structured-workout-persistence'
import { publishTaskRunStartedEvent } from '../task-run-events'
import {
  findActiveStructureGenerationRun,
  hasActiveStructureGenerationRun
} from '../structure-generation-run'
import { lockUser, USER_LOCK_TRANSACTION } from '../user-lock'
import {
  buildStructureGenerationMessage,
  enqueuePlannedWorkoutStructureGeneration,
  enqueuePlannedWorkoutStructureAdjustment,
  type StructureGenerationStatus
} from '../planned-workout-structure-trigger'
import {
  deletePlannedWorkoutForUser,
  movePlannedWorkoutForUser,
  skipPlannedWorkoutForUser,
  updatePlannedWorkoutForUser
} from '../planned-workout-service'
import { publishPlannedWorkoutToIntervals } from '../planned-workout-intervals-publish'
import {
  adaptStructuredWorkout,
  validateStructuredWorkoutLimits
} from '../../../shared/structured-workout-contract'
import { sportSearchFilter } from '../../../shared/sport-family'
import { parseToolDateRange } from './date-range'
import { hasNoDuration } from '../planned-workout-kind'
import { normalizeWorkoutSport } from '../../../shared/workout-support-matrix'
import {
  buildCanonicalPlannedWorkoutWriteData,
  writeCanonicalPlannedWorkoutStructure
} from '../../utils/canonical-planned-workout-write'
import {
  buildManualStructureEditStatusMessage,
  buildPlannedWorkoutOperationalContext,
  resolveManualEditZoneProfileSnapshot,
  resolvePreservedPlannedDurationSec,
  syncManualPlannedWorkoutStructureToIntervalsIfSynced
} from '../planned-workout-manual-structure-edit'
import { containsText } from '../../../shared/text-filter'

function generationOutcome(status: StructureGenerationStatus) {
  if (status !== 'failed') return { success: true }
  return {
    success: true,
    workout_saved: true,
    retry_tool: 'generate_planned_workout_structure',
    message: SERVER_MESSAGES.chat_intervals_failed
  }
}

const structureEditWorkoutSelect = {
  id: true,
  externalId: true,
  managedBy: true,
  publishTargets: PUBLISHED_EVENT_TARGETS,
  title: true,
  description: true,
  syncStatus: true,
  structuredWorkout: true,
  structureRevision: true,
  type: true,
  durationSec: true,
  lastGenerationSettingsSnapshot: true,
  createdFromSettingsSnapshot: true,
  user: { select: { ftp: true, lthr: true, maxHr: true } }
} as const

/** What a deletion leaves in Intervals.icu for now or for good. */
const remoteCopyOf = (deleted: { syncStatus?: string; staysInIntervals?: boolean }) => ({
  ...(deleted.syncStatus && { removal_pending: true }),
  ...(deleted.staysInIntervals && { stays_in_intervals: true })
})

const toolSyncStatus: Record<string, 'SYNCED' | 'QUEUED_FOR_SYNC' | 'LOCAL_ONLY'> = {
  synced: 'SYNCED',
  pending: 'QUEUED_FOR_SYNC',
  local: 'LOCAL_ONLY'
}

const deletedSessionSchema = (mcpContext: McpToolRuntimeContext | undefined) => {
  const schema = z.object({
    workout_id: z.string(),
    current_date: z
      .string()
      .optional()
      .describe(
        'Always pass it: the date (YYYY-MM-DD) the workout is on now, as you read it. Nothing is deleted when it has moved since.'
      ),
    reason: z.string().optional()
  })
  // Outside clients may leave the date out.
  return mcpContext
    ? schema
    : (schema.refine((input) => Boolean(input.current_date), {
        message:
          'current_date is needed: the date the workout is on now, as you read it. Call the tool again with it.'
      }) as unknown as typeof schema)
}

/** Refuses, during the delete, a workout that was approved otherwise or is on another day now. */
function assertStillTheOne(
  options: { context?: unknown } | undefined,
  args: { current_date?: string }
) {
  const approved = assertAsApproved(options)
  if (!args.current_date) return { assertCurrent: approved }
  const observed = parsePlanningDateInput('current_date', args.current_date, args)
  if ('error' in observed) return { refused: observed.error }
  return {
    assertCurrent: (workout: Record<string, unknown> & { date: Date }) => {
      approved?.(workout)
      if (workout.date.getTime() === observed.date.getTime()) return
      throw createError({
        statusCode: 409,
        message: `This workout is on ${formatDateUTC(workout.date)} now, not on ${formatDateUTC(observed.date)}. Nothing was deleted. Tell the user, and ask before you delete it.`
      })
    }
  }
}

const structureGenerationInFlightError =
  'Structure generation or adjustment is already running for this workout. Wait for it to finish before editing structure directly.'

const NO_STEPS_ERROR =
  'A rest day or note has no training steps. Nothing was changed. Give it another sport first.'

/** The adjustment that a workout is waiting for. Another change of its steps would cancel it. */
async function findRunningAdjustment(workoutId: string, client?: Parameters<typeof lockUser>[0]) {
  const run = await findActiveStructureGenerationRun(workoutId, client)
  return run?.mode === 'adjust' ? run : null
}

/** Refuses an edit made for older steps, with the current ones so that no other read is needed. */
function buildStructureChangedResult(workout: {
  structureRevision?: number
  structuredWorkout?: unknown
}) {
  return {
    success: false,
    structure_changed: true,
    error:
      'The steps of this workout were changed after they were read, so nothing was saved. Make the change again for the current steps.',
    structure_revision: workout.structureRevision,
    structured_workout: compactStructuredWorkoutForChat(workout.structuredWorkout)
  }
}

async function readStructureChangedResult(userId: string, workoutId: string) {
  const workout = await plannedWorkoutRepository.getById(workoutId, userId, {
    select: structureEditWorkoutSelect
  })
  return refuseWrite(
    workout ? buildStructureChangedResult(workout) : { error: 'Planned workout not found' }
  )
}

function chatStartTime(value: string) {
  const text = value.trim().toLowerCase()
  if (text === 'noon') return '12:00'
  return parseEventStartTime(
    text
      .replace(/^(\d{1,2})\s*([ap]\.?m\.?)$/, '$1:00$2')
      .replace(/^(\d{1,2})h$/, '$1:00')
      .replace(/^(\d{1,2})[h.](\d{2})/, '$1:$2')
  )
}

const startTimeSchema = z
  .string()
  .transform((value, ctx) => {
    const time = chatStartTime(value)
    if (time === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: SERVER_MESSAGES.event_start_time_invalid
      })
      return z.NEVER
    }
    return time
  })
  .optional()
  .describe('Start time, e.g. 07:30, 7am, 19h30, 7.30 or noon.')

const readClock = (time: string | null | undefined) => parseEventStartTime(time ?? '')

function matchesStartTime(stored: string | null, observed: string) {
  if (stored === observed) return true
  const observedTime = chatStartTime(observed)
  return (
    (readClock(stored) ?? '') === observedTime ||
    (observedTime !== null && chatStartTime(stored ?? '') === observedTime)
  )
}

/** The workouts of a day that fit the title and start time of a move without a workout ID. */
export async function findWorkoutsToReschedule(
  userId: string,
  date: Date,
  args: { title_contains?: string; current_time_of_day?: string | null }
) {
  const candidates = await plannedWorkoutRepository.list(userId, {
    startDate: date,
    endDate: date,
    limit: 50
  })

  const titleQuery = args.title_contains?.trim().toLowerCase()
  return candidates.filter((candidate) => {
    if (titleQuery && !candidate.title.toLowerCase().includes(titleQuery)) return false
    // "" names the session without a start time.
    return (
      args.current_time_of_day === undefined ||
      matchesStartTime(candidate.startTime, args.current_time_of_day ?? '')
    )
  })
}

/** The start time as the chat model read it. Read tools give null for a workout without one. */
const seenStartTimeSchema = z
  .string()
  .nullable()
  .transform((time) => time ?? '')

/** A check that throws when the workout is not the one that the athlete approved the action for. */
function assertAsApproved(options: { context?: unknown } | undefined) {
  const { refuseIfChanged } = (options?.context || {}) as Partial<ChatToolExecutionContext>
  if (!refuseIfChanged) return undefined
  return (workout: Record<string, unknown>) => {
    const refusal = refuseIfChanged(workout)
    if (refusal) throw createError({ statusCode: 409, message: refusal.error })
  }
}

/** Refuses a move that was prepared for another date or start time than the workout has now. */
function getMovedMeanwhileResult(
  workout: { date: Date; startTime: string | null },
  args: { current_date?: string; current_time_of_day?: string | null }
) {
  // MCP clients can send null for no start time: only the chat applies the transform of the schema.
  const seenTime = args.current_time_of_day === null ? '' : args.current_time_of_day
  const refuse = (now: string, seen: string) =>
    refuseWrite({
      success: false,
      error: `This workout is ${now} now, not ${seen}. Nothing was changed. Tell the user, and ask before you move it from there.`
    })
  if (args.current_date) {
    const observed = parsePlanningDateInput('current_date', args.current_date, args)
    if ('error' in observed) return observed.error
    if (workout.date.getTime() !== observed.date.getTime()) {
      return refuse(`on ${formatDateUTC(workout.date)}`, `on ${formatDateUTC(observed.date)}`)
    }
  }
  if (seenTime !== undefined && !matchesStartTime(workout.startTime, seenTime)) {
    const now = chatStartTime(workout.startTime ?? '')
    const seen = chatStartTime(seenTime)
    if (seen === null || now === null)
      return refuseWrite({
        success: false,
        error:
          'Pass the original start time in current_time_of_day or "" for no time. Nothing changed.'
      })
    const error = !now
      ? `This workout is now scheduled without a start time. The request assumed a start at ${seen}. Nothing was changed. Ask the athlete before moving it.`
      : !seen
        ? `This workout now starts at ${now}. The request assumed no start time. Nothing was changed. Ask the athlete before moving it.`
        : `This workout now starts at ${now}. The request assumed a start at ${seen}. Nothing was changed. Ask the athlete before moving it.`
    return refuseWrite({ success: false, error })
  }
  return null
}

/**
 * Moves a workout that was just read, unless someone else moves it before the save. The check runs
 * under the same row lock as the update.
 */
async function moveUnlessMovedMeanwhile(
  userId: string,
  workout: { id: string; date: Date; startTime: string | null },
  changes: Record<string, unknown>,
  options: Parameters<typeof updatePlannedWorkoutForUser>[3]
) {
  try {
    return await updatePlannedWorkoutForUser(
      userId,
      workout.id,
      {
        ...changes,
        sourceDate: formatDateUTC(workout.date),
        sourceStartTime: workout.startTime ?? null
      },
      options
    )
  } catch (error: any) {
    if (error?.statusCode !== 409) throw error
    return {
      refused: refuseWrite({ success: false, error: `${error.message} Nothing was changed.` })
    }
  }
}

/** The saved fueling targets of a day depend on its planned workouts. */
function refreshFuelingTargets(userId: string, date: Date) {
  return refreshStoredFuelingPlans(userId, [date], 'PlanningTools', {
    includePast: true,
    createMissing: true
  })
}

const STEP_INTENT_VALUES = [
  'warmup',
  'recovery',
  'easy',
  'endurance',
  'tempo',
  'threshold',
  'vo2',
  'anaerobic',
  'sprint',
  'cooldown',
  'drills',
  'strides'
] as const

const STRUCTURED_STEP_TYPE_VALUES = ['Warmup', 'Active', 'Rest', 'Cooldown'] as const
const PRIMARY_TARGET_VALUES = ['power', 'heartRate', 'pace', 'rpe'] as const

function getStructuredWorkoutLimitError(structure: unknown): string | null {
  return validateStructuredWorkoutLimits(structure).at(0)?.message || null
}

const CHAT_TARGET_SPLIT_MAX_CHARS = 240

function truncateChatText(value: string, maxChars: number) {
  const trimmed = value.trim()
  if (trimmed.length <= maxChars) return trimmed
  return `${cutAtCharacters(trimmed, maxChars - 3).trimEnd()}...`
}

function compactStructuredStepForChat(step: unknown): unknown {
  if (!step || typeof step !== 'object' || Array.isArray(step)) return step

  const source = step as Record<string, unknown>
  const compacted: Record<string, unknown> = { ...source }

  if (typeof compacted.targetSplit === 'string') {
    compacted.targetSplit = truncateChatText(compacted.targetSplit, CHAT_TARGET_SPLIT_MAX_CHARS)
  }

  if (compacted.pace && typeof compacted.pace === 'object' && !Array.isArray(compacted.pace)) {
    const pace = compacted.pace as Record<string, unknown>
    compacted.pace = {
      metric: pace.metric,
      units: pace.units,
      value: pace.value,
      range: pace.range,
      relativeToThreshold: pace.relativeToThreshold,
      ramp: pace.ramp
    }
  }

  if (
    compacted.heartRate &&
    typeof compacted.heartRate === 'object' &&
    !Array.isArray(compacted.heartRate)
  ) {
    const heartRate = compacted.heartRate as Record<string, unknown>
    compacted.heartRate = {
      metric: heartRate.metric,
      units: heartRate.units,
      value: heartRate.value,
      range: heartRate.range,
      relativeToThreshold: heartRate.relativeToThreshold,
      ramp: heartRate.ramp
    }
  }

  if (compacted.power && typeof compacted.power === 'object' && !Array.isArray(compacted.power)) {
    const power = compacted.power as Record<string, unknown>
    compacted.power = {
      metric: power.metric,
      units: power.units,
      value: power.value,
      range: power.range,
      relativeToThreshold: power.relativeToThreshold,
      ramp: power.ramp
    }
  }

  if (Array.isArray(compacted.steps)) {
    compacted.steps = compacted.steps.map((child) => compactStructuredStepForChat(child))
  }

  return compacted
}

function compactStructuredWorkoutForChat(structure: unknown) {
  if (!structure || typeof structure !== 'object' || Array.isArray(structure)) return structure

  const source = structure as Record<string, unknown>
  const compacted: Record<string, unknown> = { ...source }
  delete compacted.zoneProfileSnapshot

  if (Array.isArray(compacted.steps)) {
    compacted.steps = compacted.steps.map((step) => compactStructuredStepForChat(step))
  }

  return compacted
}

function normalizeStructuredStepTypeInput(value: unknown) {
  if (typeof value !== 'string') return value

  const normalized = value.trim().toLowerCase()
  if (!normalized) return undefined

  if (normalized === 'warmup' || normalized === 'warm-up') return 'Warmup'
  if (
    normalized === 'active' ||
    normalized === 'interval' ||
    normalized === 'intervals' ||
    normalized === 'work' ||
    normalized === 'on'
  ) {
    return 'Active'
  }
  if (normalized === 'rest' || normalized === 'recovery' || normalized === 'recover') {
    return 'Rest'
  }
  if (normalized === 'cooldown' || normalized === 'cool-down') return 'Cooldown'
  if (normalized === 'repeat' || normalized === 'repeats' || normalized === 'loop') {
    return undefined
  }

  return value
}

const structuredMessageSchema = z.union([
  z.string(),
  z.object({
    timestamp: z.number().int().nonnegative().optional(),
    text: z.string(),
    duration: z.number().int().positive().optional()
  })
])

const targetingOverrideSchema = z
  .object({
    loadPreference: z.string().optional(),
    targetPolicy: z
      .object({
        primaryMetric: z.enum(['heartRate', 'power', 'pace', 'rpe']).optional(),
        fallbackOrder: z
          .array(z.enum(['heartRate', 'power', 'pace', 'rpe']))
          .min(1)
          .max(4)
          .optional(),
        strictPrimary: z.boolean().optional(),
        allowMixedTargetsPerStep: z.boolean().optional(),
        defaultTargetStyle: z.enum(['value', 'range']).optional(),
        preferRangesForSteady: z.boolean().optional()
      })
      .optional(),
    targetFormatPolicy: z
      .object({
        heartRate: z
          .object({
            mode: z.enum(['percentLthr', 'percentMaxHr', 'zone', 'bpm']).optional(),
            preferRange: z.boolean().optional()
          })
          .optional(),
        power: z
          .object({
            mode: z.enum(['percentFtp', 'zone', 'watts']).optional(),
            preferRange: z.boolean().optional()
          })
          .optional(),
        pace: z
          .object({
            mode: z.enum(['percentPace', 'zone', 'absolutePace']).optional(),
            preferRange: z.boolean().optional()
          })
          .optional(),
        cadence: z
          .object({
            mode: z.enum(['none', 'rpm', 'rpmRange']).optional()
          })
          .optional()
      })
      .optional()
  })
  .optional()

/** Names every field, because the model makes up its own names for fields it isn't told about. */
const buildStepTargetSchema = (units: string) =>
  z
    .preprocess(
      (value) => {
        const read = readTarget(value)
        if (!read) return value
        // The numbers lose their "%" here, and `labelTargetUnits` has to know that they had one
        const target = { ...read.target, hadPercentSign: read.hasPercentSign || null }
        return Object.fromEntries(Object.entries(target).filter(([, field]) => field != null))
      },
      z
        .object({
          value: z.number().optional(),
          range: z.object({ start: z.number(), end: z.number() }).passthrough().optional(),
          units: z.string().optional().describe(`Always set it. One of: ${units}`)
        })
        .passthrough()
    )
    .optional()
    .describe(`{ value, units } or { range: { start, end }, units }`)

function buildStructuredStepSchema(depth: number): z.ZodType<any> {
  return z
    .object({
      type: z.preprocess(
        normalizeStructuredStepTypeInput,
        z.enum(STRUCTURED_STEP_TYPE_VALUES).optional()
      ),
      intent: z.enum(STEP_INTENT_VALUES).optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      durationSeconds: z.number().int().positive().optional(),
      duration: z.number().int().positive().optional(),
      distance: z.number().positive().optional(),
      reps: z.number().int().positive().optional(),
      repeat: z.number().int().positive().optional(),
      intervals: z.number().int().positive().optional(),
      primaryTarget: z.enum(PRIMARY_TARGET_VALUES).optional(),
      power: buildStepTargetSchema('"%" (of FTP), "w" or "power_zone"'),
      heartRate: buildStepTargetSchema(
        '"LTHR" (% of threshold), "HR" (% of maximum), "bpm" or "hr_zone"'
      ),
      pace: z.record(z.string(), z.unknown()).optional(),
      rpe: z.number().optional(),
      cadence: z.number().optional(),
      cadenceRange: z.record(z.string(), z.unknown()).optional(),
      ...(depth > 0 ? { steps: z.array(buildStructuredStepSchema(depth - 1)).optional() } : {})
    })
    .passthrough()
}

// Tool input schemas are converted to JSON Schema. Keep nesting bounded so the
// converter does not replace recursive step references with `any`. Deeper input
// remains accepted by passthrough and is validated by the canonical contract.
const structuredStepSchema = buildStructuredStepSchema(3)

const buildStructuredWorkoutSchema = (steps: z.ZodType<any>) =>
  z
    .object({
      description: z.string().optional(),
      coachInstructions: z.string().optional(),
      messages: z.array(structuredMessageSchema).optional(),
      steps: z
        .array(steps)
        .optional()
        .describe(
          'Intervals of a ride, run, swim or other endurance workout. Give every step a duration or distance and a target (power, heartRate, pace or rpe).'
        ),
      exercises: z
        .array(z.record(z.string(), z.unknown()))
        .optional()
        .describe('Strength workouts only. Never put endurance intervals here.'),
      blocks: z
        .array(z.record(z.string(), z.unknown()))
        .optional()
        .describe(
          'Strength workouts only, in place of exercises: { type, title, durationSec, steps: [{ name, prescriptionMode, loadMode, setRows: [{ value, loadValue, restOverride }] }] }.'
        )
    })
    .passthrough()
    .refine(
      (value) =>
        value.description !== undefined ||
        value.coachInstructions !== undefined ||
        value.messages !== undefined ||
        value.steps !== undefined ||
        value.exercises !== undefined ||
        value.blocks !== undefined,
      {
        message:
          'structured_workout must include at least one of: description, coachInstructions, messages, steps, exercises, blocks'
      }
    )

const structuredWorkoutSchema = buildStructuredWorkoutSchema(structuredStepSchema)

// Repeats with their steps. Deeper nesting passes through; describing it would cost tokens each turn.
const newWorkoutStructureSchema = buildStructuredWorkoutSchema(buildStructuredStepSchema(1))

/**
 * The model sometimes sends the intervals of a ride, run or swim inside `exercises`, which only
 * strength workouts use. Saved like that, the workout shows no intervals and gets almost no load,
 * so the model has to send them again as steps.
 */
function getMisplacedIntervalsError(structure: Record<string, unknown>, workoutType: unknown) {
  const sport = normalizeWorkoutSport(String(workoutType || ''))
  if (!['ride', 'run', 'swim'].includes(sport)) return null
  if (Array.isArray(structure.steps) && structure.steps.length > 0) return null
  const hasStrengthEntries = [structure.exercises, structure.blocks].some(
    (entries) => Array.isArray(entries) && entries.length > 0
  )
  if (!hasStrengthEntries) return null

  return 'Nothing was saved: this workout needs its intervals in structured_workout.steps, not in exercises. Call the tool again with steps, and use reps with nested steps for repeats.'
}

/** Strength blocks sent by the chat get the ids, set rows and exercise list of the editor's. */
function completeStrengthBlocks(
  structure: any,
  workoutType: unknown
): { structure: any; error?: undefined } | { error: string } {
  if (!Array.isArray(structure?.blocks) || !structure.blocks.length) return { structure }
  // Completed blocks replace the steps, which are what counts in a session with intervals.
  const sport = normalizeWorkoutSport(String(workoutType || ''))
  if (['ride', 'run', 'swim'].includes(sport) && structure.steps?.length) {
    const { blocks: _blocks, exercises: _exercises, ...intervals } = structure
    return { structure: intervals }
  }
  try {
    return { structure: normalizeStructuredStrengthWorkout(structure) }
  } catch (error: any) {
    return { error: `Nothing was saved: ${error.message}` }
  }
}

const writtenPaceKey = ({ value, range, rangeMps }: any) =>
  JSON.stringify(range ? [range.start, range.end] : rangeMps ? [rangeMps.min, rangeMps.max] : value)

/**
 * A swim split or CSS percentage that is given anew wins over the pace worked out from the old one,
 * and a pace given anew wins over the old split or percentage.
 */
function dropOutdatedSwimTargets(structure: any, previous: any) {
  if (!Array.isArray(structure?.steps) || !Array.isArray(previous?.steps)) return
  const before = listRepeatedLeafSteps(previous)
  const paces = new Set(before.flatMap(({ step }) => (step.pace ? writtenPaceKey(step.pace) : [])))
  const splits = new Set(before.map(({ step }) => step.targetSplit))
  const percents = new Set(before.map(({ step }) => step.cssPercent))
  for (const { step } of listRepeatedLeafSteps(structure)) {
    if (!step.pace) continue
    const isOldPace = paces.has(writtenPaceKey(step.pace))
    if (step.targetSplit && matchesSplit(step) === false) {
      if (isOldPace && !splits.has(step.targetSplit)) delete step.pace
      else if (!isOldPace && splits.has(step.targetSplit)) delete step.targetSplit
    }
    if (step.cssPercent && step.pace) {
      if (isOldPace && !percents.has(step.cssPercent)) delete step.pace
      else if (!isOldPace && percents.has(step.cssPercent)) delete step.cssPercent
    }
  }
}

/** Turns steps from the chat into the structure to save, with what its load is calculated from. */
async function prepareStructure(
  userId: string,
  structure: unknown,
  workout: {
    type?: string | null
    durationSec?: number | null
    structuredWorkout?: unknown
    user?: { ftp?: number | null; lthr?: number | null; maxHr?: number | null } | null
  },
  rebaseZones?: boolean,
  targetingOverride?: WorkoutTargetingOverride | null,
  targetEdits?: TargetEdits
) {
  const sportSettings = withIndoorFtp(
    await sportSettingsRepository.getForActivityType(userId, workout.type || ''),
    workout.type,
    workout.user?.ftp
  )
  const { targetPolicy, targetFormatPolicy } = resolveWorkoutTargeting(
    sportSettings,
    targetingOverride
  )
  const refs = {
    ftp: Number(sportSettings?.ftp || workout.user?.ftp || 0),
    lthr: Number(sportSettings?.lthr || workout.user?.lthr || 0),
    maxHr: Number(sportSettings?.maxHr || workout.user?.maxHr || 0),
    thresholdPace: Number(sportSettings?.thresholdPace || 0),
    hrZones: Array.isArray(sportSettings?.hrZones) ? sportSettings.hrZones : [],
    powerZones: Array.isArray(sportSettings?.powerZones) ? sportSettings.powerZones : [],
    paceZones: Array.isArray(sportSettings?.paceZones) ? sportSettings.paceZones : []
  }
  if (normalizeWorkoutSport(workout.type || '') === 'swim') {
    dropOutdatedSwimTargets(structure, workout.structuredWorkout)
  }
  if (targetEdits && (targetPolicy.strictPrimary || !targetPolicy.allowMixedTargetsPerStep)) {
    preferEditedTargets(targetEdits)
  }
  const normalized = normalizeStructuredWorkoutForPersistence(structure, {
    refs,
    targetPolicy,
    targetFormatPolicy,
    workoutType: workout.type || '',
    keepNamedTargets: true,
    requestedFormats: targetingOverride?.targetFormatPolicy
  })
  const limitError = getStructuredWorkoutLimitError(normalized)
  if (limitError) return { refused: { success: false, error: limitError } }
  const canonical = adaptStructuredWorkout(normalized, {
    source: 'MANUAL_EDIT',
    zoneProfileSnapshot: resolveManualEditZoneProfileSnapshot({
      existingStructuredWorkout: workout.structuredWorkout,
      sportSettings,
      rebaseZones
    })
  })
  if (!canonical || canonical.diagnostics?.length) {
    return {
      refused: {
        success: false,
        error: 'Structure has unresolved target units.',
        diagnostics: canonical?.diagnostics
      }
    }
  }

  const fallbackOrder = targetPolicy.fallbackOrder as Array<'power' | 'heartRate' | 'pace' | 'rpe'>
  const preservePlannedDuration = resolvePreservedPlannedDurationSec({
    canonical,
    existingDurationSec: workout.durationSec,
    refs,
    fallbackOrder,
    workoutType: workout.type
  })
  return { canonical, sportSettings, refs, fallbackOrder, preservePlannedDuration }
}

/** The fields of a new workout that has its steps from the start. */
async function buildNewWorkoutStructure(
  userId: string,
  structure: Record<string, unknown>,
  type: string,
  durationSec: number,
  targetingOverride?: WorkoutTargetingOverride | null
): Promise<
  | { refused: { success: boolean; error: string }; fields?: undefined }
  | { refused?: undefined; fields: Record<string, unknown> }
> {
  const refuse = (error: string) => ({ refused: { success: false, error } })
  const inputError =
    getStructuredWorkoutLimitError(structure) ||
    getMisplacedIntervalsError(structure, type) ||
    readStepLengthNames(structure) ||
    labelTargetUnits(structure)
  if (inputError) return refuse(inputError)

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { ftp: true, lthr: true, maxHr: true }
  })
  const strength = completeStrengthBlocks(structure, type)
  if (strength.error !== undefined) return refuse(strength.error)
  const prepared = await prepareStructure(
    userId,
    strength.structure,
    { type, durationSec, user },
    false,
    targetingOverride
  )
  if (prepared.refused) return { refused: prepared.refused }
  const { canonical, refs, fallbackOrder, preservePlannedDuration } = prepared
  try {
    return {
      fields: buildCanonicalPlannedWorkoutWriteData({
        source: 'MANUAL_EDIT',
        structure: canonical,
        zoneProfileSnapshot: canonical.zoneProfileSnapshot,
        syncStatus: 'LOCAL_ONLY',
        refs,
        fallbackOrder,
        workoutType: type,
        preservePlannedDuration,
        incrementRevision: false
      }).data
    }
  } catch (error: any) {
    if (!error?.statusCode) throw error
    return refuse(`Nothing was saved: ${error.message}`)
  }
}

const parsePlanningDateInput = (field: string, value: string, input: Record<string, unknown>) => {
  const parsed = parseCalendarDate(value)
  if (!parsed) {
    return { error: refuseWrite(buildInvalidCalendarDateResult(field, value, input)) }
  }
  return { date: parsed }
}

const patchOperationSchema = z.object({
  op: z.enum(['add', 'replace', 'remove']),
  path: z
    .string()
    .describe(
      'Dot path inside structured workout (e.g. "steps.0.name", "messages.1", "coachInstructions"). In strength workouts with blocks, change single sets at "blocks.0.steps.0.setRows.1.loadValue"; "exercises.0.weight" (also reps, duration, sets, rest) changes all sets of that exercise.'
    ),
  value: z.unknown().optional()
})

const parsePatchPath = (rawPath: string): string[] => {
  const normalized = rawPath
    .trim()
    .replace(/^structured_workout\./, '')
    .replace(/^structuredWorkout\./, '')
    .replace(/^\./, '')

  if (!normalized) {
    throw new Error('Patch path cannot be empty')
  }

  return normalized.split('.').filter(Boolean)
}

const toArrayIndex = (segment: string, length: number, allowEnd = false): number => {
  if (segment === '-' && allowEnd) return length
  const index = Number(segment)
  if (!Number.isInteger(index)) {
    throw new Error(`Invalid array index "${segment}"`)
  }
  if (index < 0) {
    throw new Error(`Array index out of bounds: ${index}`)
  }
  return index
}

const resolvePatchParent = (root: any, pathSegments: string[]) => {
  let parent = root

  for (let i = 0; i < pathSegments.length - 1; i++) {
    const segment = pathSegments[i]!
    if (segment === '__proto__' || segment === 'constructor' || segment === 'prototype') {
      throw new Error(`Unsafe patch path segment "${segment}"`)
    }

    if (Array.isArray(parent)) {
      const index = toArrayIndex(segment, parent.length)
      if (index >= parent.length) {
        throw new Error(`Array path segment out of bounds at "${segment}"`)
      }
      parent = parent[index]
      continue
    }

    if (parent === null || typeof parent !== 'object') {
      throw new Error(`Path segment "${segment}" does not resolve to an object or array`)
    }

    if (!(segment in parent)) {
      throw new Error(`Path segment "${segment}" does not exist`)
    }
    parent = parent[segment]
  }

  return { parent, key: pathSegments[pathSegments.length - 1]! }
}

/** The fields of a step that say its target or length, by the steps that an edit wrote them on. */
type TargetEdits = Map<any, Set<string>>

const EDITED_TARGETS = ['power', 'heartRate', 'pace']

const LENGTH_NAMES: Record<string, string> = {
  duration: 'durationSeconds',
  durationSec: 'durationSeconds',
  durationSeconds: 'durationSeconds',
  distance: 'distance',
  distanceMeters: 'distance'
}

/** Notes what an edit of a step wrote, and gives a length its usual name. */
function readStepEdit(root: any, path: string[], operation: any, edits: TargetEdits): string[] {
  if (path[0] !== 'steps') return path
  const at = path.findIndex(
    (segment, index) =>
      [...EDITED_TARGETS, 'targetSplit', 'cssPercent', 'primaryTarget'].includes(segment) ||
      (index === path.length - 1 && segment in LENGTH_NAMES)
  )
  if (at < 2) return path
  const step = resolvePatchParent(root, path.slice(0, at + 1)).parent
  if (!step || typeof step !== 'object' || Array.isArray(step)) return path
  const field = path[at]!
  const name = LENGTH_NAMES[field]
  if (name) {
    delete step.prescribedBy
    if (operation.op !== 'remove') {
      step.prescribedBy = name === 'distance' ? 'distance' : 'time'
      // The step may hold the value under its usual name or not at all.
      if (!(name in step)) step[name] = 0
    }
    if (name === 'durationSeconds') delete step.duration
    return [...path.slice(0, at), name]
  }
  if (operation.op !== 'remove') {
    const fields = edits.get(step) ?? new Set<string>()
    edits.set(step, fields.add(path.slice(at, at + 2).join('.')))
  }
  return path
}

/** Where a step keeps a single target, the one that an edit wrote is the one to keep. */
function preferEditedTargets(edits: TargetEdits) {
  for (const [step, fields] of edits) {
    if (fields.has('primaryTarget')) continue
    const written = [...fields]
      .map((field) => field.split('.')[0]!)
      .map((field) => (field === 'targetSplit' || field === 'cssPercent' ? 'pace' : field))
    if (written.length > 0 && !written.includes(step.primaryTarget)) {
      step.primaryTarget = written.at(-1)
    }
  }
}

const PACE_VALUES = ['value', 'range', 'rangeMps', 'relativeToThreshold', 'zone']

/** What was worked out from a target that an edit changed, so that it is worked out again. */
function dropReplacedTargets(edits: TargetEdits) {
  for (const [step, fields] of edits) {
    const written = [...fields].flatMap((field) =>
      field.startsWith('pace.') ? field.slice(5) : []
    )
    const setsPace = written.length > 0 || fields.has('pace')
    if (written.length && step.pace) {
      const changesValue = written.some((field) => PACE_VALUES.includes(field))
      for (const field of [...PACE_VALUES, 'kind']) {
        if (written.includes(field)) continue
        if (changesValue || !['value', 'range'].includes(field))
          Reflect.deleteProperty(step.pace, field)
      }
      const share = step.pace.relativeToThreshold
      if (written.includes('relativeToThreshold') && share) {
        step.pace = { range: { start: share.min, end: share.max }, units: 'Pace' }
      }
    } else if (!setsPace && (fields.has('targetSplit') || fields.has('cssPercent'))) {
      delete step.pace
    }
    if (setsPace || fields.has('cssPercent')) {
      if (!fields.has('targetSplit')) delete step.targetSplit
    }
    if (setsPace || fields.has('targetSplit')) {
      if (!fields.has('cssPercent')) delete step.cssPercent
    }
  }
}

const applyStructurePatchOperation = (
  structuredWorkout: any,
  operation: any,
  edits: TargetEdits
) => {
  let pathSegments = parsePatchPath(operation.path)
  if (applyStrengthSummaryPatch(structuredWorkout, pathSegments, operation)) return
  pathSegments = readStepEdit(structuredWorkout, pathSegments, operation, edits)
  const { parent, key } = resolvePatchParent(structuredWorkout, pathSegments)

  if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
    throw new Error(`Unsafe patch key "${key}"`)
  }

  if (operation.op === 'add') {
    if (operation.value === undefined) {
      throw new Error(`Patch operation "add" requires a value`)
    }

    if (Array.isArray(parent)) {
      const index = toArrayIndex(key, parent.length, true)
      if (index > parent.length) {
        throw new Error(`Array index out of bounds: ${index}`)
      }
      parent.splice(index, 0, operation.value)
      return
    }

    if (parent === null || typeof parent !== 'object') {
      throw new Error('Cannot add value to non-object parent')
    }

    parent[key] = operation.value
    return
  }

  if (operation.op === 'replace') {
    if (operation.value === undefined) {
      throw new Error(`Patch operation "replace" requires a value`)
    }

    if (Array.isArray(parent)) {
      const index = toArrayIndex(key, parent.length)
      if (index >= parent.length) {
        throw new Error(`Array index out of bounds: ${index}`)
      }
      parent[index] = operation.value
      return
    }

    if (parent === null || typeof parent !== 'object') {
      throw new Error('Cannot replace value on non-object parent')
    }

    if (!(key in parent)) {
      throw new Error(`Path "${operation.path}" does not exist for replace`)
    }
    parent[key] = operation.value
    return
  }

  if (operation.op === 'remove') {
    if (Array.isArray(parent)) {
      const index = toArrayIndex(key, parent.length)
      if (index >= parent.length) {
        throw new Error(`Array index out of bounds: ${index}`)
      }
      parent.splice(index, 1)
      return
    }

    if (parent === null || typeof parent !== 'object') {
      throw new Error('Cannot remove value from non-object parent')
    }

    if (!(key in parent)) {
      throw new Error(`Path "${operation.path}" does not exist for remove`)
    }
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    delete parent[key]
  }
}

const trainingWeekLookupBaseSchema = z.object({
  week_id: z.string().optional().describe('TrainingWeek ID to update'),
  workout_id: z
    .string()
    .optional()
    .describe('Planned workout ID whose linked training week should be updated')
})

const trainingWeekUpdateSchema = trainingWeekLookupBaseSchema
  .extend({
    tss_target: z.number().int().min(0).max(MAX_WEEKLY_TSS, GOAL_MESSAGES.load).optional(),
    volume_target_minutes: z
      .number()
      .int()
      .min(0)
      .max(MAX_WEEKLY_HOURS * 60, GOAL_MESSAGES.hours)
      .optional(),
    focus_key: z
      .string()
      .optional()
      .describe(`One of: ${TRAINING_BLOCK_FOCUSES.map(({ value }) => value).join(', ')}`),
    focus_label: z.string().optional().describe('The name of the focus as the athlete sees it'),
    is_recovery: z
      .boolean()
      .optional()
      .describe('Follows a new focus by itself, so pass it only to set something else')
  })
  .refine((value) => value.week_id || value.workout_id, {
    message: 'Provide either week_id or workout_id'
  })

/**
 * Required from the chat model only: MCP clients may not send it yet, and approvals that were open
 * when the field was added run without it.
 */
const requiredInChat = <T extends z.ZodTypeAny>(
  mcpContext: McpToolRuntimeContext | undefined,
  schema: T
) => (mcpContext ? schema.optional() : schema) as z.ZodOptional<T>

/** Lets the chat model reschedule only with the schedule it read, for the same clients as above. */
const requiresSeenSchedule = <T extends z.ZodTypeAny>(
  mcpContext: McpToolRuntimeContext | undefined,
  schema: T
) =>
  (mcpContext
    ? schema
    : schema.refine(
        (input) =>
          (!input.date && input.time_of_day === undefined) ||
          (input.current_date && input.current_time_of_day !== undefined),
        {
          message:
            'A new date or time_of_day needs current_date and current_time_of_day: the date and start time the workout has now, as you read them. Pass "" as current_time_of_day when it has no start time. Call the tool again with all the changes.'
        }
      )) as unknown as T

class StructureChanged extends Error {}

async function saveStructureEdit(
  userId: string,
  options: Parameters<typeof writeCanonicalPlannedWorkoutStructure>[0],
  replaceGeneration?: { revision: number }
) {
  try {
    return await prisma.$transaction(async (tx) => {
      // A generation that starts now locks the same workout and runs in another order.
      await lockUser(tx, userId)
      // The write ends every run, and with an adjustment also what the athlete asked it for.
      if (await findRunningAdjustment(options.plannedWorkoutId, tx)) return null
      if (replaceGeneration) {
        const { count } = await tx.plannedWorkout.updateMany({
          where: {
            id: options.plannedWorkoutId,
            userId,
            structureRevision: replaceGeneration.revision
          },
          data: { generationRevision: { increment: 1 } }
        })
        if (!count) return null
      }
      const write = await writeCanonicalPlannedWorkoutStructure({ ...options, tx })
      // Superseding a generation happens before the revision check. Roll it back on conflict.
      if (write.stale) throw new StructureChanged()
      return write
    }, USER_LOCK_TRANSACTION)
  } catch (error) {
    if (error instanceof StructureChanged) return { stale: true as const, workout: undefined }
    throw error
  }
}

async function finishStructureEdit(
  userId: string,
  workout_id: string,
  existing: any,
  saved: NonNullable<Awaited<ReturnType<typeof writeCanonicalPlannedWorkoutStructure>>['workout']>,
  canonical: Parameters<
    typeof syncManualPlannedWorkoutStructureToIntervalsIfSynced
  >[0]['canonical'],
  sportSettings: Parameters<
    typeof syncManualPlannedWorkoutStructureToIntervalsIfSynced
  >[0]['sportSettings'],
  replacesGeneration = false
) {
  let updated = saved
  try {
    await refreshFuelingTargets(userId, updated.date)
    let priorSyncStatus = existing.syncStatus
    if (replacesGeneration && priorSyncStatus === 'LOCAL_ONLY') {
      // The generation that ended here would have published the new workout.
      const upload = await autoUploadPlannedWorkoutToIntervalsIfEnabled(updated)
      if (upload.attempted) {
        priorSyncStatus = upload.synced ? 'SYNCED' : 'PENDING'
        updated = ((await plannedWorkoutRepository.getById(workout_id, userId)) as any) || updated
      }
    }
    const sync = await syncManualPlannedWorkoutStructureToIntervalsIfSynced({
      userId,
      plannedWorkoutId: workout_id,
      priorSyncStatus,
      updatedWorkout: updated,
      canonical,
      sportSettings,
      liveUserFtp: existing.user?.ftp
    })
    if (priorSyncStatus === 'SYNCED' && existing.syncStatus !== 'SYNCED' && !sync.synced) {
      // The event exists, but without its steps.
      await prisma.plannedWorkout.updateMany({
        where: { id: workout_id, userId },
        data: { syncStatus: 'PENDING' }
      })
    }

    return { updated, sync }
  } catch {
    return { updated, sync: { synced: false, sync_status: 'PENDING' as const } }
  }
}

export const planningTools = (
  userId: string,
  timezone: string,
  aiSettings: AiSettings,
  mcpContext?: McpToolRuntimeContext,
  // The tools are built for each turn, so this holds what the calls of one turn added.
  addedThisTurn: AddedLoads = new Map()
) => ({
  get_planned_workouts: tool({
    description: 'Get a list of planned workouts for a specific date range.',
    inputSchema: z.object({
      start_date: z.string().optional().describe('YYYY-MM-DD (defaults to today)'),
      end_date: z.string().optional().describe('YYYY-MM-DD'),
      limit: z.number().int().positive().max(100).optional(),
      offset: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('Number of matches to skip for the next page')
    }),
    execute: async ({ start_date, end_date, limit = 20, offset = 0 }) => {
      const range = parseToolDateRange(start_date, end_date)
      if ('error' in range) return range.error
      const start = range.start ?? getUserLocalDate(timezone)
      const end = range.end

      const [workouts, total] = await Promise.all([
        plannedWorkoutRepository.list(userId, {
          offset,
          startDate: start,
          endDate: end,
          limit,
          select: {
            id: true,
            date: true,
            startTime: true,
            title: true,
            type: true,
            durationSec: true,
            tss: true,
            description: true,
            ...COMPLETION_FIELDS
          }
        }),
        prisma.plannedWorkout.count({
          where: { userId, date: { gte: start, lte: end }, ...NOT_TEMPLATE_WHERE }
        })
      ])

      return {
        count: workouts.length,
        total,
        has_more: offset + workouts.length < total,
        workouts: workouts.map((w) => ({
          id: w.id,
          date: formatDateUTC(w.date),
          time: w.startTime,
          title: w.title,
          type: w.type,
          duration: w.durationSec ? Math.round(w.durationSec / 60) + ' min' : undefined,
          tss: w.tss,
          description: w.description,
          ...completionField(w)
        }))
      }
    }
  }),

  search_planned_workouts: tool({
    description: 'Search for planned workouts by title, description or type.',
    inputSchema: z.object({
      query: z.string().describe('Search term for title or description'),
      type: z.string().optional().describe('Sport, as in get_recent_workouts'),
      start_date: z.string().optional().describe('YYYY-MM-DD'),
      end_date: z.string().optional().describe('YYYY-MM-DD'),
      limit: z.number().int().positive().max(100).optional(),
      offset: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('Number of matches to skip for the next page')
    }),
    execute: async ({ query, type, start_date, end_date, limit = 10, offset = 0 }) => {
      const range = parseToolDateRange(start_date, end_date)
      if ('error' in range) return range.error
      const { start, end } = range

      const where: any = {
        OR: [{ title: containsText(query) }, { description: containsText(query) }]
      }

      if (type) {
        where.AND = [sportSearchFilter(type)]
      }

      const [workouts, total] = await Promise.all([
        plannedWorkoutRepository.list(userId, {
          offset,
          startDate: start,
          endDate: end,
          where,
          limit,
          select: {
            id: true,
            date: true,
            startTime: true,
            title: true,
            type: true,
            durationSec: true,
            description: true,
            ...COMPLETION_FIELDS
          }
        }),
        prisma.plannedWorkout.count({
          where: { userId, date: { gte: start, lte: end }, AND: [NOT_TEMPLATE_WHERE, where] }
        })
      ])

      return {
        count: workouts.length,
        total,
        has_more: offset + workouts.length < total,
        workouts: workouts.map((w) => ({
          id: w.id,
          date: formatDateUTC(w.date),
          time: w.startTime,
          title: w.title,
          type: w.type,
          duration: w.durationSec ? Math.round(w.durationSec / 60) + ' min' : undefined,
          description: w.description,
          ...completionField(w)
        }))
      }
    }
  }),

  get_current_plan: tool({
    description:
      'Get the current plan: this week with its daily workouts and summary (`plan`), and the multi-week training plan with its blocks (`training_plan`). That plan is over if it has `ended_on`. If a plan that starts later has replaced it, that one is `next_training_plan`. Pass a date to get the week of that day instead, with its `week_id`, dates and targets, also when it has no workouts yet.',
    inputSchema: z.object({
      date: z
        .string()
        .optional()
        .describe('YYYY-MM-DD, any day of the week to read. Defaults to today.')
    }),
    execute: async ({ date }) => {
      const asked = date ? parsePlanningDateInput('date', date, { date }) : null
      if (asked && 'error' in asked) return asked.error
      const today = asked?.date ?? getUserLocalDate(timezone)
      const current = await readCurrentPlan(userId, today)
      const { weeklyPlan, endedWeeklyPlan, planOfDay, trainingPlan, trainingWeek, week } = current
      const { nextPlan, startsOn, endedOn } = planOfDay
      const describePlan = (plan: NonNullable<typeof trainingPlan>) => ({
        id: plan.id,
        name: plan.name || undefined,
        ...(plan !== nextPlan && endedOn && { ended_on: endedOn }),
        ...(plan === (nextPlan ?? trainingPlan) && startsOn && { starts_on: startsOn }),
        blocks: plan.blocks.map((block) => ({
          id: block.id,
          name: block.name,
          type: block.type,
          order: block.order,
          duration_weeks: block.durationWeeks,
          primary_focus: block.primaryFocus
        }))
      })
      // The notes speak of today.
      const notes = asked ? [] : describePlanOfDay(planOfDay, timezone, today)
      const training = trainingPlan
        ? {
            training_plan: describePlan(trainingPlan),
            ...(nextPlan && { next_training_plan: describePlan(nextPlan) }),
            ...(notes.length > 0 && { training_plan_notes: notes.join(' ') })
          }
        : {}

      if (week) {
        const planJson = weeklyPlan?.planJson as any
        return {
          ...training,
          plan: {
            id: weeklyPlan?.id,
            week_id: trainingWeek?.id,
            week_start: formatDateUTC(week.weekStartDate),
            week_end: formatDateUTC(week.weekEndDate),
            days_planned: weeklyPlan?.daysPlanned,
            status: weeklyPlan?.status,
            target_tss: week.targetTss,
            target_minutes: week.targetMinutes,
            focus: trainingWeek ? weekFocus(trainingWeek) || undefined : undefined,
            is_recovery: trainingWeek?.isRecovery,
            total_tss: week.totalTss,
            total_minutes: week.totalMinutes,
            workout_count: week.workoutCount,
            summary: planJson?.weekSummary,
            days: week.days,
            generated_at: weeklyPlan ? formatUserDate(weeklyPlan.createdAt, timezone) : undefined,
            model_version: weeklyPlan?.modelVersion
          }
        }
      }

      if (!endedWeeklyPlan) {
        return {
          ...training,
          message: trainingPlan ? 'No weekly plan found' : 'No training plan found',
          suggestion: 'Ask me to plan your week'
        }
      }

      const last = await readLiveWeek(userId, endedWeeklyPlan)
      return {
        ...training,
        message: `No weekly plan covers ${asked ? date : 'today'}. The last one ended on ${formatDateUTC(endedWeeklyPlan.weekEndDate)}.`,
        suggestion: 'Ask me to plan your week',
        last_plan: {
          id: endedWeeklyPlan.id,
          week_start: formatDateUTC(endedWeeklyPlan.weekStartDate),
          week_end: formatDateUTC(endedWeeklyPlan.weekEndDate),
          total_tss: last.totalTss,
          workout_count: last.workoutCount,
          summary: (endedWeeklyPlan.planJson as any)?.weekSummary
        }
      }
    }
  }),

  update_training_week: tool({
    description:
      'Update only the target or focus of a training week: weekly TSS, volume, recovery status, or focus of an existing plan week. The workouts on the calendar stay as they are, so this does not make a week lighter by itself: for that, generate the week again. A volume of 0 takes the week off and removes its open generated workouts, but none that the athlete added or edited.',
    inputSchema: trainingWeekUpdateSchema,
    needsApproval: async () => true,
    execute: async (
      {
        week_id,
        workout_id,
        tss_target,
        volume_target_minutes,
        focus_key,
        focus_label,
        is_recovery
      },
      options
    ) => {
      const updateData: Record<string, unknown> = {}

      if (tss_target !== undefined) updateData.tssTarget = tss_target
      if (volume_target_minutes !== undefined)
        updateData.volumeTargetMinutes = volume_target_minutes
      if (focus_key !== undefined) updateData.focusKey = focus_key
      if (focus_label !== undefined) updateData.focusLabel = focus_label
      if (is_recovery !== undefined) updateData.isRecovery = is_recovery

      if (Object.keys(updateData).length === 0) {
        return refuseWrite({
          success: false,
          error:
            'No training week fields provided. Update at least one of tss_target, volume_target_minutes, focus_key, focus_label, or is_recovery.'
        })
      }

      let targetWeekId = week_id

      if (!targetWeekId && workout_id) {
        const workout = (await plannedWorkoutRepository.getById(workout_id, userId, {
          select: {
            id: true,
            title: true,
            trainingWeekId: true
          }
        })) as any

        if (!workout) {
          return refuseWrite({ success: false, error: 'Planned workout not found.' })
        }

        if (!workout.trainingWeekId) {
          return refuseWrite({
            success: false,
            error: 'Planned workout is not linked to a training week.'
          })
        }

        targetWeekId = workout.trainingWeekId
      }

      const week = (await trainingWeekRepository.getById(targetWeekId!, {
        include: {
          block: {
            include: {
              plan: {
                select: {
                  id: true,
                  userId: true,
                  status: true,
                  name: true
                }
              }
            }
          }
        }
      })) as any

      if (!week || week.block?.plan?.userId !== userId) {
        return refuseWrite({ success: false, error: 'Training week not found.' })
      }

      Object.assign(updateData, completeWeekFocus(week, updateData))

      if (
        typeof updateData.isRecovery === 'boolean' &&
        volume_target_minutes === undefined &&
        tss_target === undefined
      ) {
        Object.assign(
          updateData,
          await recoveryTargets(week, week.block.plan.id, updateData.isRecovery)
        )
      }

      if (volume_target_minutes !== undefined && tss_target === undefined) {
        updateData.tssTarget = scaleTssTargetToVolume(week, volume_target_minutes)
      }
      Object.assign(updateData, outdatedTssTarget(week, updateData))

      if (volume_target_minutes !== undefined && volume_target_minutes > MAX_WEEKLY_HOURS * 60) {
        return refuseWrite({ success: false, error: GOAL_MESSAGES.hours })
      }
      if (typeof updateData.tssTarget === 'number' && updateData.tssTarget > MAX_WEEKLY_TSS) {
        return refuseWrite({
          success: false,
          error:
            tss_target === undefined
              ? 'The scaled weekly load exceeds 10,000. Pass tss_target with the volume.'
              : GOAL_MESSAGES.load
        })
      }
      const isWeekOff = volume_target_minutes !== undefined && isRestWeek(updateData)
      const assertApproved = assertAsApproved(options)
      let updatedWeek
      try {
        updatedWeek = isWeekOff
          ? await saveWeekOff(userId, week, week.block.plan.id, async (tx) => {
              // Extending an earlier block moves the week to other days, whose sessions must stay.
              const current = await tx.trainingWeek.findUnique({
                where: { id: targetWeekId! },
                select: TRAINING_WEEK_IDENTITY
              })
              if (!isSameTrainingWeek(current, { ...week, id: targetWeekId! })) {
                throw createError({
                  statusCode: 409,
                  message: 'The dates of this training week were changed in the meantime.'
                })
              }
              assertApproved?.(current!)
              return trainingWeekRepository.update(targetWeekId!, updateData as any, tx)
            })
          : await trainingWeekRepository.update(targetWeekId!, updateData as any)
      } catch (error: any) {
        if (error?.statusCode !== 409) throw error
        return refuseWrite({
          success: false,
          error: `${error.message} Nothing was changed. Read the week again and ask the athlete.`
        })
      }
      const loadWarning = await weekTargetWarning(userId, timezone, updatedWeek, week)

      return {
        success: true,
        week: {
          id: updatedWeek.id,
          week_number: updatedWeek.weekNumber,
          start_date: formatDateUTC(updatedWeek.startDate),
          end_date: formatDateUTC(updatedWeek.endDate),
          tss_target: updatedWeek.tssTarget,
          volume_target_minutes: updatedWeek.volumeTargetMinutes,
          focus_key: updatedWeek.focusKey,
          focus_label: updatedWeek.focusLabel,
          is_recovery: updatedWeek.isRecovery,
          plan_id: week.block.plan.id,
          plan_status: week.block.plan.status,
          plan_name: week.block.plan.name || undefined
        },
        ...(loadWarning ? { training_load_warning: loadWarning } : {}),
        message: isWeekOff
          ? 'Training week updated successfully. It is off now, so its open generated workouts were removed.'
          : 'The target of the training week was updated. The workouts on the calendar were not changed.'
      }
    }
  }),

  get_planned_workout_details: tool({
    description: 'Get detailed information about a specific planned workout.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the planned workout')
    }),
    execute: async ({ workout_id }) => {
      const workout = (await plannedWorkoutRepository.getById(workout_id, userId, {
        include: {
          user: { select: { ftp: true } },
          completedWorkouts: COMPLETION_FIELDS.completedWorkouts,
          trainingWeek: {
            include: {
              block: {
                include: {
                  plan: true
                }
              }
            }
          }
        }
      })) as any

      if (!workout) return { error: 'Planned workout not found' }

      const week = workout.trainingWeek
      const operational = await buildPlannedWorkoutOperationalContext(userId, {
        id: workout.id,
        type: workout.type,
        syncConflict: workout.syncConflict,
        pendingRemoteStructuredWorkout: workout.pendingRemoteStructuredWorkout,
        lastGenerationSettingsSnapshot: workout.lastGenerationSettingsSnapshot,
        createdFromSettingsSnapshot: workout.createdFromSettingsSnapshot,
        structuredWorkout: workout.structuredWorkout,
        user: workout.user
      })
      return {
        success: true,
        workout_id: workout.id,
        title: workout.title,
        date: formatDateUTC(workout.date),
        start_time: workout.startTime,
        type: workout.type,
        duration_minutes: workout.durationSec ? Math.round(workout.durationSec / 60) : undefined,
        distance_meters: workout.distanceMeters ?? undefined,
        tss: workout.tss,
        description: workout.description,
        sync_status: workout.syncStatus,
        completion_status: sessionStatus(workout),
        has_structure: hasRenderableStructure(workout.structuredWorkout),
        sync_conflict: operational.sync_conflict,
        has_pending_remote_structure: operational.has_pending_remote_structure,
        structure_generation_in_flight: operational.structure_generation_in_flight,
        settings_staleness: operational.settings_staleness,
        has_unresolved_targets: operational.has_unresolved_targets,
        structure_source: operational.structure_source,
        training_context: week
          ? {
              plan_name: week.block?.plan?.name,
              block_name: week.block?.name,
              week_number: week.weekNumber,
              focus: weekFocus(week) || week.block?.primaryFocus
            }
          : undefined,
        message:
          'Summary only. Use get_planned_workout_structure for full interval steps or exercises.'
      }
    }
  }),

  get_planned_workout_structure: tool({
    description:
      'Get only the structured workout data (steps/exercises/instructions) for a planned workout.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the planned workout')
    }),
    execute: async ({ workout_id }) => {
      const workout = (await plannedWorkoutRepository.getById(workout_id, userId, {
        select: {
          id: true,
          title: true,
          date: true,
          type: true,
          durationSec: true,
          distanceMeters: true,
          structuredWorkout: true,
          structureRevision: true,
          updatedAt: true
        }
      })) as any

      if (!workout) return { error: 'Planned workout not found' }

      return {
        success: true,
        workout_id: workout.id,
        title: workout.title,
        date: formatDateUTC(workout.date),
        type: workout.type,
        duration_minutes: workout.durationSec ? Math.round(workout.durationSec / 60) : undefined,
        distance_meters: workout.distanceMeters ?? undefined,
        has_structure: Boolean(workout.structuredWorkout),
        structure_revision: workout.structureRevision,
        structured_workout: workout.structuredWorkout
          ? compactStructuredWorkoutForChat(workout.structuredWorkout)
          : null,
        updated_at: workout.updatedAt
      }
    }
  }),

  set_planned_workout_structure: tool({
    description:
      'Replace the full planned workout structure directly. Use this when you know the complete desired structure, for example because the user named the steps. For small/localized edits, prefer patch_planned_workout_structure instead of replacing everything. Zone targets are preserved from the existing workout by default; set rebase_zones=true only when you intentionally want current sport settings applied.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the planned workout'),
      structured_workout: structuredWorkoutSchema,
      structure_revision: z
        .number()
        .int()
        .optional()
        .describe(
          'Pass it when the new steps are based on steps you read: the structure_revision of that result.'
        ),
      rebase_zones: z
        .boolean()
        .optional()
        .describe(
          'When true, rebind zone/FTP targets to current sport settings instead of preserving the workout snapshot.'
        )
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ workout_id, structured_workout, structure_revision, rebase_zones }) => {
      const limitError = getStructuredWorkoutLimitError(structured_workout)
      if (limitError) return refuseWrite({ success: false, error: limitError })
      const existing = (await plannedWorkoutRepository.getById(workout_id, userId, {
        select: structureEditWorkoutSelect
      })) as any

      if (!existing) return refuseWrite({ error: 'Planned workout not found' })
      if (structure_revision !== undefined && structure_revision !== existing.structureRevision) {
        return refuseWrite(buildStructureChangedResult(existing))
      }
      const misplacedError = getMisplacedIntervalsError(structured_workout, existing.type)
      if (misplacedError) return refuseWrite({ success: false, error: misplacedError })
      const unitsError =
        readStepLengthNames(structured_workout) || labelTargetUnits(structured_workout)
      if (unitsError) return refuseWrite({ success: false, error: unitsError })
      // Named steps win over a first generation, which the write below ends. Once a structure exists,
      // the job may be publishing it. An adjustment always holds what the athlete asked for.
      const replacesGeneration = await hasActiveStructureGenerationRun(workout_id)
      if (
        replacesGeneration &&
        (hasRenderableStructure(existing.structuredWorkout) ||
          (await findRunningAdjustment(workout_id)))
      ) {
        return refuseWrite({
          success: false,
          structure_job_in_flight: true,
          error: structureGenerationInFlightError
        })
      }
      const strength = completeStrengthBlocks(structured_workout, existing.type)
      if (strength.error !== undefined) {
        return refuseWrite({ success: false, error: strength.error })
      }
      const prepared = await prepareStructure(userId, strength.structure, existing, rebase_zones)
      if (prepared.refused) return refuseWrite(prepared.refused)
      const { canonical, sportSettings, refs, fallbackOrder, preservePlannedDuration } = prepared

      const write = await saveStructureEdit(
        userId,
        {
          plannedWorkoutId: workout_id,
          source: 'MANUAL_EDIT',
          structure: canonical,
          zoneProfileSnapshot: canonical.zoneProfileSnapshot,
          syncStatus: existing.syncStatus,
          refs,
          fallbackOrder,
          workoutType: existing.type,
          preservePlannedDuration,
          handSetLoad: 'scale',
          extra: { ...athleteTakeoverFields(existing), modifiedLocally: true },
          ...(structure_revision !== undefined && {
            expectedStructureRevision: structure_revision
          })
        },
        replacesGeneration ? { revision: existing.structureRevision } : undefined
      )
      if (!write) {
        return refuseWrite({
          success: false,
          structure_job_in_flight: true,
          error: structureGenerationInFlightError
        })
      }
      if (write.stale) return await readStructureChangedResult(userId, workout_id)
      const { updated, sync } = await finishStructureEdit(
        userId,
        workout_id,
        existing,
        write.workout!,
        canonical,
        sportSettings,
        replacesGeneration
      )
      return {
        success: true,
        workout_id: updated.id,
        status: sync.sync_status,
        intervals_synced: sync.synced,
        zone_profile_rebased: Boolean(rebase_zones),
        message: buildManualStructureEditStatusMessage({
          sync_status: sync.sync_status,
          intervals_synced: sync.synced,
          zone_profile_rebased: Boolean(rebase_zones) && sync.sync_status !== 'PENDING'
        }),
        structure_revision: updated.structureRevision,
        structured_workout: updated.structuredWorkout
      }
    }
  }),

  patch_planned_workout_structure: tool({
    description:
      'Patch specific parts of a planned workout structure using add/replace/remove operations. Prefer this for explicit, localized structural edits such as changing one duration, target, repeat count, adding/removing one step, or editing cooldown/warmup. This is safer than adjust_planned_workout when the requested change is deterministic.',
    inputSchema: z.object({
      workout_id: z.string().describe('The ID of the planned workout'),
      structure_revision: requiredInChat(mcpContext, z.number().int()).describe(
        'The structure_revision of the result you took the steps and their positions from. If it has none, call get_planned_workout_structure first.'
      ),
      operations: z
        .array(patchOperationSchema)
        .min(1)
        .describe('All changes of this workout together, in the order in which they are applied')
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ workout_id, structure_revision, operations }, options) => {
      const existing = (await plannedWorkoutRepository.getById(workout_id, userId, {
        select: structureEditWorkoutSelect
      })) as any

      if (!existing) return refuseWrite({ error: 'Planned workout not found' })
      if (await hasActiveStructureGenerationRun(workout_id)) {
        return refuseWrite({
          success: false,
          structure_job_in_flight: true,
          error: structureGenerationInFlightError
        })
      }
      if (!existing.structuredWorkout || typeof existing.structuredWorkout !== 'object') {
        return refuseWrite({
          success: false,
          error: 'No structured workout exists yet. Use generate or set first.'
        })
      }
      if (structure_revision !== undefined && structure_revision !== existing.structureRevision) {
        return refuseWrite(buildStructureChangedResult(existing))
      }
      // An approval from before the revision was stored: its positions can be those of other steps.
      const { isApproved } = (options?.context || {}) as Partial<ChatToolExecutionContext>
      if (
        isApproved &&
        structure_revision === undefined &&
        operations.some(({ path }) => /(^|\.)\d+(\.|$)/.test(path.trim()))
      ) {
        return refuseWrite({
          ...buildStructureChangedResult(existing),
          error:
            'This change was prepared some time ago, and the steps may have changed since, so nothing was saved. Tell the user, and offer the change again for the current steps.'
        })
      }

      let writing = false
      try {
        let patched = withOneSpelling(JSON.parse(JSON.stringify(existing.structuredWorkout)))
        const targetEdits: TargetEdits = new Map()
        for (const operation of operations) {
          const value = structuredClone(operation.value)
          // The blocks and exercises of a strength workout name their lengths in another way.
          const isStepEdit = parsePatchPath(operation.path)[0] === 'steps'
          const valueError = isStepEdit ? readStepLengthNames({ steps: [value].flat() }) : null
          if (valueError) return refuseWrite({ success: false, error: valueError })
          applyStructurePatchOperation(patched, { ...operation, value }, targetEdits)
        }
        dropReplacedTargets(targetEdits)
        const editsStrength = operations.some((operation) =>
          ['blocks', 'exercises'].includes(parsePatchPath(operation.path)[0]!)
        )
        const editsBlocks = operations.some(
          (operation) => parsePatchPath(operation.path)[0] === 'blocks'
        )
        // Also when the last block went, so that its exercises go with it.
        if (
          editsStrength &&
          Array.isArray(patched.blocks) &&
          (editsBlocks || patched.blocks.length)
        ) {
          patched.exercises = flattenStrengthBlocksToExercises(patched.blocks)
        }
        if (editsBlocks) {
          const strength = completeStrengthBlocks(patched, existing.type)
          if (strength.error !== undefined) {
            return refuseWrite({ success: false, error: strength.error })
          }
          patched = strength.structure
        }
        const limitError = getStructuredWorkoutLimitError(patched)
        if (limitError) return refuseWrite({ success: false, error: limitError })
        const unitsError = labelTargetUnits(patched)
        if (unitsError) return refuseWrite({ success: false, error: unitsError })

        const prepared = await prepareStructure(
          userId,
          patched,
          existing,
          undefined,
          undefined,
          targetEdits
        )
        if (prepared.refused) return refuseWrite(prepared.refused)
        const { canonical, sportSettings, refs, fallbackOrder, preservePlannedDuration } = prepared

        writing = true
        const write = await saveStructureEdit(userId, {
          plannedWorkoutId: workout_id,
          source: 'MANUAL_EDIT',
          structure: canonical,
          zoneProfileSnapshot: canonical.zoneProfileSnapshot,
          syncStatus: existing.syncStatus,
          refs,
          fallbackOrder,
          workoutType: existing.type,
          preservePlannedDuration,
          handSetLoad: 'scale',
          extra: { ...athleteTakeoverFields(existing), modifiedLocally: true },
          expectedStructureRevision: existing.structureRevision
        })
        if (!write) {
          return refuseWrite({
            success: false,
            structure_job_in_flight: true,
            error: structureGenerationInFlightError
          })
        }
        if (write.stale) return await readStructureChangedResult(userId, workout_id)
        const { updated, sync } = await finishStructureEdit(
          userId,
          workout_id,
          existing,
          write.workout!,
          canonical,
          sportSettings
        )
        return {
          success: true,
          workout_id: updated.id,
          status: sync.sync_status,
          intervals_synced: sync.synced,
          applied_operations: operations.length,
          message: buildManualStructureEditStatusMessage({
            sync_status: sync.sync_status,
            intervals_synced: sync.synced
          }),
          structure_revision: updated.structureRevision,
          structured_workout: updated.structuredWorkout
        }
      } catch (e: any) {
        const failure = {
          success: false,
          error: e?.message || 'Failed to patch structured workout.'
        }
        return writing ? failure : refuseWrite(failure)
      }
    }
  }),

  create_planned_workout: tool({
    description:
      'Create a future planned workout in the calendar. If the user gives a relative date like "next Monday" or "tomorrow", first call `resolve_temporal_reference` and use its `resolved_date` here.',
    inputSchema: z.object({
      date: z.string().describe('Date (YYYY-MM-DD)'),
      time_of_day: startTimeSchema,
      title: z.string(),
      description: z.string().optional(),
      type: z.string().describe('Sport type (Ride, Run, Swim, etc)'),
      duration_minutes: z
        .number()
        .int()
        .positive()
        .max(1440)
        .describe('Planned duration in minutes'),
      tss: z
        .number()
        .min(0)
        .max(WORKOUT_LIMITS.tss.max)
        .optional()
        .describe(
          'Planned TSS. Without is_tss_from_user it is an estimate that the steps replace.'
        ),
      is_tss_from_user: z
        .boolean()
        .optional()
        .describe(
          'Set to true when the user named the TSS themselves, so that it is kept. Never for your own estimate.'
        ),
      distance_meters: z
        .number()
        .positive()
        .max(WORKOUT_LIMITS.distanceMeters.max)
        .optional()
        .describe('Planned distance in meters, when the user names one for the session'),
      intensity: z
        .string()
        .optional()
        .describe('Intensity description (e.g. "Zone 2", "Intervals")'),
      structured_workout: newWorkoutStructureSchema
        .optional()
        .describe(
          'Exactly the steps or intervals the user named. Leave it out when they named none: the steps are then chosen automatically.'
        ),
      generate_structure: z
        .boolean()
        .optional()
        .default(true)
        .describe(
          'Set to false for rest days, holidays, or simple unstructured events. Without effect when structured_workout is given.'
        ),
      targeting_override: targetingOverrideSchema.describe(
        'Optional per-workout targeting override for this generation only (does not change profile defaults).'
      )
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async (args, options) => {
      const startTime = args.time_of_day == null ? undefined : chatStartTime(args.time_of_day)
      if (startTime === null)
        return refuseWrite({ success: false, error: invalidStartTime().message })
      const canGenerateStructure =
        !mcpContext ||
        (mcpContext.enabledPhases.has('async') && mcpContext.scopes.has('ai:generate'))
      // A structure that only holds a description names no steps.
      const namedStructure = hasRenderableStructure(args.structured_workout)
        ? args.structured_workout
        : undefined
      const requestedGenerate =
        !namedStructure && args.generate_structure !== false && !hasNoDuration(args)
      const shouldGenerate = requestedGenerate && canGenerateStructure
      const generationSkippedByPolicy = requestedGenerate && !canGenerateStructure

      // 0. Quota Check
      if (shouldGenerate) {
        await checkQuota(userId, 'generate_structured_workout')
      }

      const parsedDate = parsePlanningDateInput('date', args.date, args)
      if ('error' in parsedDate) return parsedDate.error

      const chatContext = (options?.context || {}) as Partial<ChatToolExecutionContext>
      const deterministicExternalId = chatContext.lineageId
        ? `ai-turn-${hashToolArgs(
            buildToolIdempotencyKey(
              chatContext.lineageId,
              'create_planned_workout',
              hashToolArgs(args)
            )
          ).slice(0, 24)}`
        : `ai-gen-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`

      const existingByExternalId = await prisma.plannedWorkout.findUnique({
        where: {
          userId_externalId: {
            userId,
            externalId: deterministicExternalId
          }
        }
      })

      if (existingByExternalId) {
        let structureStatus: StructureGenerationStatus = 'skipped'
        let runId: string | undefined
        let generationRunId: string | undefined
        let structureError: string | undefined

        if (shouldGenerate) {
          const existingWorkout = await plannedWorkoutRepository.getById(
            existingByExternalId.id,
            userId,
            {
              select: { id: true, structuredWorkout: true }
            }
          )

          if (existingWorkout && hasRenderableStructure(existingWorkout.structuredWorkout)) {
            structureStatus = 'exists'
          } else {
            try {
              const enqueue = await enqueuePlannedWorkoutStructureGeneration({
                userId,
                plannedWorkoutId: existingByExternalId.id,
                targetingOverride: args.targeting_override || null,
                quotaCheckedAtEnqueue: true
              })
              if (enqueue.status !== 'queued') throw new Error(enqueue.error)
              structureStatus = 'queued'
              runId = enqueue.runId
              generationRunId = enqueue.generationRunId
            } catch (e) {
              structureStatus = 'failed'
              structureError = e instanceof Error ? e.message : String(e)
            }
          }
        }

        return {
          workout_id: existingByExternalId.id,
          date: formatDateUTC(existingByExternalId.date),
          start_time: existingByExternalId.startTime,
          outcome: 'already_exists',
          ...(requestedGenerate ? { structure_generation: structureStatus } : {}),
          ...(generationSkippedByPolicy
            ? { structure_generation_skipped_reason: 'ai_generation_not_permitted' }
            : {}),
          ...(runId ? { run_id: runId } : {}),
          ...(generationRunId ? { generation_run_id: generationRunId } : {}),
          ...(structureError ? { structure_error: structureError } : {}),
          message: generationSkippedByPolicy
            ? 'Planned workout already exists; structured interval generation was skipped because AI generation is not enabled for this connection.'
            : buildStructureGenerationMessage({
                outcome: 'already_exists',
                requested: shouldGenerate,
                status: structureStatus
              }),
          ...generationOutcome(structureStatus)
        }
      }

      const plannedDurationSec = args.duration_minutes * 60
      const structure = namedStructure
        ? await buildNewWorkoutStructure(
            userId,
            namedStructure,
            args.type,
            plannedDurationSec,
            args.targeting_override
          )
        : null
      if (structure?.refused) return refuseWrite(structure.refused)
      const durationSec = Number(structure?.fields.durationSec || plannedDurationSec)
      const givenLoad = args.is_tss_from_user ? args.tss : undefined

      // Picked as the workout is saved: calls of one step run in parallel.
      const defaultStartTime = startTime ? null : await getDefaultWorkoutStartTime(userId)
      const pickStartTime = async (client: Prisma.TransactionClient) => ({
        startTime: await pickStartTimeForDay({
          userId,
          date: parsedDate.date,
          type: args.type,
          durationSec,
          defaultStartTime,
          client
        })
      })

      // Create a PlannedWorkout, not a Workout
      const data = {
        userId,
        date: parsedDate.date,
        ...(startTime && { startTime }),
        title: args.title,
        description:
          args.description &&
          args.intensity &&
          !args.description.toLowerCase().includes(args.intensity.toLowerCase())
            ? `${args.description}\n\n${args.intensity}`
            : args.description || args.intensity,
        type: args.type,
        ...(structure && { ...structure.fields }),
        durationSec,
        tss: givenLoad ?? (structure?.fields.tss as number | null | undefined) ?? args.tss,
        ...(args.distance_meters && { distanceMeters: Math.round(args.distance_meters) }),
        // Marked, so that generated or calculated steps do not replace the load the user gave.
        ...(givenLoad !== undefined &&
          (structure
            ? {
                structuredWorkout: markHandSetLoad(structure.fields.structuredWorkout, true)
              }
            : { rawJson: enteredLoadMark(givenLoad) })),
        externalId: deterministicExternalId,
        syncStatus: 'LOCAL_ONLY' as const,
        completionStatus: 'PENDING' as const
      }
      const workout = await plannedWorkoutRepository.create(
        data,
        ...(startTime ? [] : [pickStartTime])
      )

      const loadWarning = await sessionLoadWarning(
        userId,
        timezone,
        workout,
        undefined,
        addedThisTurn
      )

      await refreshFuelingTargets(userId, workout.date)

      let structureStatus: StructureGenerationStatus = shouldGenerate ? 'failed' : 'skipped'
      let runId: string | undefined
      let generationRunId: string | undefined
      let structureError: string | undefined
      // Other sessions can take what was left when this call was checked.
      let isOutOfAllowance = false
      if (shouldGenerate) {
        try {
          const queued = await enqueuePlannedWorkoutStructureGeneration({
            userId,
            plannedWorkoutId: workout.id,
            targetingOverride: args.targeting_override || null,
            source: 'chat',
            quotaCheckedAtEnqueue: true
          })
          if (queued.status !== 'queued') throw new Error(queued.error)
          structureStatus = 'queued'
          runId = queued.runId
          generationRunId = queued.generationRunId
        } catch (e) {
          isOutOfAllowance = isQuotaExceededError(e)
          if (isOutOfAllowance) {
            structureStatus = 'skipped'
          } else {
            console.error('Failed to trigger structured workout generation:', e)
            structureStatus = 'failed'
            structureError = e instanceof Error ? e.message : String(e)
          }
        }
      }

      let uploadPending = false
      if (!shouldGenerate || isOutOfAllowance) {
        try {
          const upload = await autoUploadPlannedWorkoutToIntervalsIfEnabled({
            id: workout.id,
            userId,
            externalId: workout.externalId,
            date: workout.date,
            startTime: workout.startTime,
            title: workout.title,
            description: workout.description,
            type: workout.type,
            durationSec: workout.durationSec,
            tss: workout.tss,
            managedBy: workout.managedBy
          })
          uploadPending = Boolean(upload?.attempted && !upload.synced)
        } catch {
          uploadPending = true
        }
      }

      return {
        workout_id: workout.id,
        // A later move has to name them, and the start time is often picked here
        date: formatDateUTC(parsedDate.date),
        start_time: workout.startTime,
        outcome: 'created',
        ...(structure && {
          structure_generation: 'exists' as const,
          structured_workout: compactStructuredWorkoutForChat(workout.structuredWorkout),
          structure_revision: workout.structureRevision,
          duration_minutes: Math.round(durationSec / 60),
          tss: workout.tss
        }),
        ...(requestedGenerate ? { structure_generation: structureStatus } : {}),
        ...(generationSkippedByPolicy
          ? { structure_generation_skipped_reason: 'ai_generation_not_permitted' }
          : {}),
        ...(isOutOfAllowance ? { structure_generation_skipped_reason: 'quota_exceeded' } : {}),
        ...(runId ? { run_id: runId } : {}),
        ...(generationRunId ? { generation_run_id: generationRunId } : {}),
        ...(structureError ? { structure_error: structureError } : {}),
        ...(uploadPending ? { status: 'PENDING', intervals_synced: false } : {}),
        ...(loadWarning ? { training_load_warning: loadWarning } : {}),
        message: isOutOfAllowance
          ? "Workout saved without steps: your plan's allowance for generating intervals is used up. Add them once it refills."
          : uploadPending
            ? 'Planned workout saved. Intervals.icu sync is pending.'
            : generationSkippedByPolicy
              ? 'Planned workout created without structured intervals because AI generation is not enabled for this connection.'
              : structure
                ? 'Planned workout created with the steps you named.'
                : !requestedGenerate && args.type !== 'Rest'
                  ? // Approvals from before structured_workout was added leave out the named steps.
                    'Planned workout created without steps. If you named steps or intervals, ask me to add them now.'
                  : buildStructureGenerationMessage({
                      outcome: 'created',
                      requested: shouldGenerate,
                      status: structureStatus
                    }),
        ...generationOutcome(structureStatus)
      }
    }
  }),

  update_planned_workout: tool({
    description:
      'Update an existing planned workout. Date, start time, duration, sport, title, description and TSS can all change together in one call, so use this for combined changes such as "make it 60 minutes and move it to Friday". If updating the date from a relative phrase, first call `resolve_temporal_reference` and use its `resolved_date`.',
    inputSchema: requiresSeenSchedule(
      mcpContext,
      z
        .object({
          workout_id: z.string(),
          date: z
            .string()
            .optional()
            .describe('New date (YYYY-MM-DD). Needs current_date and current_time_of_day.'),
          current_date: z
            .string()
            .optional()
            .describe(
              'Always pass it with a new date or time_of_day: the date (YYYY-MM-DD) the workout is on now, as you read it'
            ),
          current_time_of_day: seenStartTimeSchema
            .optional()
            .describe(
              'Always pass it with a new date or time_of_day: the start time exactly as read, or "" when the workout has none'
            ),
          time_of_day: startTimeSchema,
          title: z.string().optional(),
          description: z.string().optional(),
          type: z.string().optional(),
          duration_minutes: z.number().int().positive().max(1440).optional(),
          tss: z
            .number()
            .min(0)
            .max(WORKOUT_LIMITS.tss.max)
            .optional()
            .describe('Only a TSS that the user named themselves, never your own estimate'),
          generate_structure: z
            .boolean()
            .optional()
            .describe(
              'Set to true to regenerate structured intervals after the update. Defaults to false — use only when duration, type, intensity, or structure changed, or the user asked to rebuild intervals.'
            ),
          targeting_override: targetingOverrideSchema.describe(
            'Optional per-workout targeting override for this regeneration only (does not change profile defaults).'
          )
        })
        // A misnamed field such as duration_seconds would be dropped, and nothing changed
        .strict()
    ),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async (args) => {
      const startTime = args.time_of_day == null ? undefined : chatStartTime(args.time_of_day)
      if (startTime === null)
        return refuseWrite({ success: false, error: invalidStartTime().message })
      const edits = [args.title, args.description, args.type, args.tss, args.duration_minutes]
      if (
        !args.date &&
        startTime === undefined &&
        edits.every((value) => value === undefined) &&
        args.generate_structure !== true
      ) {
        return refuseWrite({
          success: false,
          error:
            'No change given. Nothing was saved. Pass date, time_of_day, title, description, type, duration_minutes, tss or generate_structure: true.'
        })
      }
      const canGenerateStructure =
        !mcpContext ||
        (mcpContext.enabledPhases.has('async') && mcpContext.scopes.has('ai:generate'))
      const existing = await plannedWorkoutRepository.getById(args.workout_id, userId, {
        select: {
          id: true,
          date: true,
          startTime: true,
          type: true,
          category: true,
          durationSec: true,
          tss: true
        }
      })
      if (!existing) return refuseWrite({ success: false, error: 'Planned workout not found' })

      const requestedRegenerate =
        args.generate_structure === true &&
        !hasNoDuration({ type: args.type || existing.type, category: existing.category })
      const shouldRegenerateStructure = requestedRegenerate && canGenerateStructure
      const regenerationSkippedByPolicy = requestedRegenerate && !canGenerateStructure

      // 0. Quota Check
      if (shouldRegenerateStructure) {
        await checkQuota(userId, 'generate_structured_workout')
      }

      const changes: Record<string, unknown> = {
        title: args.title,
        description: args.description,
        type: args.type,
        startTime,
        duration_minutes: args.duration_minutes,
        tss: args.tss
      }
      if (args.date) {
        const parsedDate = parsePlanningDateInput('date', args.date, args)
        if ('error' in parsedDate) return parsedDate.error
        changes.date = parsedDate.date
      }
      const changesSteps =
        requestedRegenerate ||
        (args.type !== undefined && args.type !== existing.type) ||
        (args.duration_minutes !== undefined && args.duration_minutes * 60 !== existing.durationSec)
      if (changesSteps && (await findRunningAdjustment(existing.id))) {
        return refuseWrite({
          success: false,
          error:
            'An adjustment of this workout is still running, and this change would cancel it. Nothing was saved. For another duration now, call adjust_planned_workout with duration_minutes: it keeps the running request. A new date alone can be saved now. For anything else, tell the athlete to ask again in a minute or two.'
        })
      }
      const changesSchedule = Boolean(args.date) || args.time_of_day !== undefined
      if (changesSchedule) {
        const refused = getMovedMeanwhileResult(existing, args)
        if (refused) return refused
      }

      const options = {
        publishLocal: false,
        returnPendingOnSyncError: true,
        restartGeneration: !shouldRegenerateStructure
      }
      const saved = changesSchedule
        ? await moveUnlessMovedMeanwhile(userId, existing, changes, options)
        : await updatePlannedWorkoutForUser(userId, args.workout_id, changes, options)
      if ('refused' in saved) return saved.refused
      const { workout, syncStatus } = saved
      const loadWarning = await sessionLoadWarning(
        userId,
        timezone,
        workout,
        existing,
        addedThisTurn
      )

      let structureStatus: StructureGenerationStatus = 'skipped'
      let structureError: string | undefined
      let runId: string | undefined
      let generationRunId: string | undefined
      if (shouldRegenerateStructure) {
        try {
          const queued = await enqueuePlannedWorkoutStructureGeneration({
            userId,
            plannedWorkoutId: workout.id,
            targetingOverride: args.targeting_override || null,
            source: 'chat',
            quotaCheckedAtEnqueue: true
          })
          if (queued.status !== 'queued') throw new Error(queued.error)
          structureStatus = 'queued'
          runId = queued.runId
          generationRunId = queued.generationRunId
        } catch (e) {
          console.error('Failed to trigger structured workout regeneration:', e)
          structureStatus = 'failed'
          structureError = e instanceof Error ? e.message : String(e)
        }
      }

      return {
        workout_id: workout.id,
        ...(requestedRegenerate ? { structure_generation: structureStatus } : {}),
        ...(regenerationSkippedByPolicy
          ? {
              structure_generation_skipped_reason: 'ai_generation_not_permitted',
              message:
                'Planned workout updated without regenerating structured intervals because AI generation is not enabled for this connection.'
            }
          : {}),
        ...(runId ? { run_id: runId } : {}),
        ...(generationRunId ? { generation_run_id: generationRunId } : {}),
        ...(structureError ? { structure_error: structureError } : {}),
        ...(loadWarning ? { training_load_warning: loadWarning } : {}),
        status: toolSyncStatus[syncStatus],
        ...generationOutcome(structureStatus)
      }
    }
  }),

  reschedule_planned_workout: tool({
    description:
      'Reschedule an existing planned workout to a new date/time, and change nothing else. When its duration, sport or anything else changes too, use update_planned_workout for all of it. To swap two workouts, use swap_planned_workouts. Prefer this over delete + create when moving sessions. If the user gives a relative target date like "next Monday" or "tomorrow", first call `resolve_temporal_reference` and use its `resolved_date` as `new_date`.',
    inputSchema: z
      .object({
        workout_id: z.string().optional().describe('Planned workout ID if known'),
        current_date: requiredInChat(mcpContext, z.string()).describe(
          'The date (YYYY-MM-DD) the workout is on now, as you read it. Finds the workout when workout_id is unknown, and stops the move when it was moved in the meantime.'
        ),
        title_contains: z
          .string()
          .optional()
          .describe('Optional title text used to disambiguate lookup'),
        current_time_of_day: requiredInChat(mcpContext, seenStartTimeSchema).describe(
          'Pass the start time exactly as read, or "" for no time. Also used for lookup without an ID.'
        ),
        new_date: z.string().describe('Target date YYYY-MM-DD'),
        new_time_of_day: startTimeSchema
      })
      .strict(
        'This tool changes only the date and start time. Nothing was saved. Call update_planned_workout once with date, time_of_day and all the other changes.'
      ),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async (args) => {
      const startTime =
        args.new_time_of_day == null ? undefined : chatStartTime(args.new_time_of_day)
      if (startTime === null)
        return refuseWrite({ success: false, error: invalidStartTime().message })
      let workoutId = args.workout_id
      const parsedNewDate = parsePlanningDateInput('new_date', args.new_date, args)
      if ('error' in parsedNewDate) return parsedNewDate.error

      if (!workoutId) {
        if (!args.current_date) {
          return refuseWrite({
            success: false,
            error:
              'workout_id is required unless you provide current_date for lookup before rescheduling.'
          })
        }

        const parsedCurrentDate = parsePlanningDateInput('current_date', args.current_date, args)
        if ('error' in parsedCurrentDate) return parsedCurrentDate.error

        const filtered = await findWorkoutsToReschedule(userId, parsedCurrentDate.date, args)

        if (filtered.length === 0) {
          return refuseWrite({
            success: false,
            error: 'No matching planned workout found for the provided lookup criteria.'
          })
        }

        if (filtered.length > 1) {
          return refuseWrite({
            success: false,
            error: 'Multiple planned workouts matched. Please provide workout_id.',
            matches: filtered.slice(0, 5).map((w) => ({
              workout_id: w.id,
              date: formatDateUTC(w.date),
              time_of_day: w.startTime,
              title: w.title
            }))
          })
        }

        workoutId = filtered[0]!.id
      }

      const existing = await plannedWorkoutRepository.getById(workoutId, userId, {
        select: {
          id: true,
          date: true,
          startTime: true,
          title: true,
          type: true,
          durationSec: true,
          tss: true
        }
      })
      if (!existing) return refuseWrite({ success: false, error: 'Planned workout not found' })
      const refused = getMovedMeanwhileResult(existing, args)
      if (refused) return refused

      const saved = await moveUnlessMovedMeanwhile(
        userId,
        existing,
        { date: parsedNewDate.date, startTime },
        { publishLocal: false, returnPendingOnSyncError: true }
      )
      if ('refused' in saved) return saved.refused
      const { workout: updated, syncStatus } = saved
      const loadWarning = await sessionLoadWarning(
        userId,
        timezone,
        updated,
        existing,
        addedThisTurn
      )

      return {
        success: true,
        workout_id: updated.id,
        title: existing.title,
        previous_date: formatDateUTC(existing.date),
        previous_time_of_day: existing.startTime,
        new_date: formatDateUTC(updated.date),
        new_time_of_day: updated.startTime,
        ...(loadWarning ? { training_load_warning: loadWarning } : {}),
        status: toolSyncStatus[syncStatus],
        message:
          syncStatus === 'pending'
            ? 'Planned workout rescheduled. Intervals.icu sync is pending.'
            : 'Planned workout rescheduled.'
      }
    }
  }),

  swap_planned_workouts: tool({
    description:
      'Swap the days of two planned workouts in one step, so that either both move or neither does. Use this instead of two reschedule_planned_workout calls when the user wants two workouts to trade places. Each workout keeps its own start time, steps and duration.',
    inputSchema: z
      .object({
        workout_id: z.string(),
        current_date: z
          .string()
          .describe('The date (YYYY-MM-DD) this workout is on now, as you read it'),
        current_time_of_day: seenStartTimeSchema.describe(
          'Its start time exactly as read, or "" for no time'
        ),
        other_workout_id: z.string().describe('The workout to swap days with'),
        other_current_date: z
          .string()
          .describe('The date (YYYY-MM-DD) the other workout is on now, as you read it'),
        other_current_time_of_day: seenStartTimeSchema.describe(
          'The start time of the other workout exactly as read, or "" for no time'
        )
      })
      .strict(
        'This tool only swaps the days of two workouts. Nothing was saved. Make other changes with update_planned_workout.'
      ),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async (args) => {
      const seen = [
        {
          id: args.workout_id,
          current_date: args.current_date,
          current_time_of_day: args.current_time_of_day
        },
        {
          id: args.other_workout_id,
          current_date: args.other_current_date,
          current_time_of_day: args.other_current_time_of_day
        }
      ]
      if (args.workout_id === args.other_workout_id) {
        return refuseWrite({ success: false, error: 'Pass two different workouts to swap.' })
      }
      const select = {
        id: true,
        date: true,
        startTime: true,
        title: true,
        type: true,
        durationSec: true,
        tss: true
      } as const
      const read = (id: string) => plannedWorkoutRepository.getById(id, userId, { select })
      const before = await Promise.all(seen.map(({ id }) => read(id)))
      const [first, second] = before
      if (!first || !second) {
        return refuseWrite({ success: false, error: 'Planned workout not found' })
      }
      const refused =
        getMovedMeanwhileResult(first, seen[0]!) ?? getMovedMeanwhileResult(second, seen[1]!)
      if (refused) return refused
      if (first.date.getTime() === second.date.getTime()) {
        return refuseWrite({
          success: false,
          error:
            'Both workouts are on the same day, so there is nothing to swap. To change their start times, use update_planned_workout for each.'
        })
      }

      try {
        await movePlannedWorkoutForUser(
          userId,
          first.id,
          formatDateUTC(second.date),
          second.id,
          formatDateUTC(first.date),
          undefined,
          (current, swapped) => {
            for (const [now, was] of [
              [current, first],
              [swapped, second]
            ] as const) {
              if (!now) continue
              if (now.date.getTime() !== was.date.getTime() || now.startTime !== was.startTime) {
                throw createError({
                  statusCode: 409,
                  message: 'One of the workouts was rescheduled in the meantime.'
                })
              }
            }
          }
        )
      } catch (error: any) {
        if (error?.statusCode !== 409 && error?.statusCode !== 404) throw error
        return refuseWrite({ success: false, error: `${error.message} Nothing was changed.` })
      }

      const after = [
        { ...first, date: second.date },
        { ...second, date: first.date }
      ]
      let loadWarning: string | undefined
      for (const [index, workout] of after.entries()) {
        loadWarning ??= await sessionLoadWarning(
          userId,
          timezone,
          workout,
          before[index],
          addedThisTurn
        )
      }
      return {
        success: true,
        workouts: after.map((workout, index) => ({
          workout_id: workout.id,
          title: workout.title,
          previous_date: formatDateUTC(before[index]!.date),
          new_date: formatDateUTC(workout.date),
          time_of_day: workout.startTime
        })),
        ...(loadWarning ? { training_load_warning: loadWarning } : {}),
        message: 'The two planned workouts swapped days.'
      }
    }
  }),

  skip_planned_workout: tool({
    description:
      'Mark a planned workout as skipped. It stays on the calendar with its steps, but no longer counts as planned training. Use this when the user will not do or did not do a session. Use delete_planned_workout only when they want it gone. Moving a skipped workout to another day plans it again.',
    inputSchema: z.object({ workout_id: z.string() }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ workout_id }, options) => {
      try {
        const skipped = await skipPlannedWorkoutForUser(
          userId,
          workout_id,
          assertAsApproved(options)
        )
        return {
          success: true,
          workout_id,
          title: skipped.title,
          date: formatDateUTC(skipped.date),
          message: 'Planned workout marked as skipped. It stays on the calendar.'
        }
      } catch (error: any) {
        if (error?.statusCode !== 409 && error?.statusCode !== 404) throw error
        return refuseWrite({ success: false, error: error.message })
      }
    }
  }),

  adjust_planned_workout: tool({
    description:
      'Adjust a planned workout structure using AI instructions. Use this for qualitative or whole-workout rewrites that require coaching judgment, such as making the session easier/harder overall, adapting it to different equipment, changing the workout objective, or rebalancing multiple blocks together. It can also set the duration, but not the date, start time, sport or title. Do NOT use this for simple deterministic edits that patch_planned_workout_structure can handle directly.',
    inputSchema: z
      .object({
        workout_id: z.string(),
        instructions: z
          .string()
          .describe(
            'High-level adjustment request requiring AI judgment (e.g. "make it easier overall", "adapt for HR only", "turn this into a tempo workout"). If the user specifies exact structural edits, prefer patch_planned_workout_structure instead.'
          ),
        duration_minutes: z.number().int().positive().max(1440).optional(),
        intensity: z.enum(['recovery', 'easy', 'moderate', 'hard', 'very_hard']).optional(),
        targeting_override: targetingOverrideSchema.describe(
          'Optional per-workout targeting override for this adjustment only (does not change profile defaults).'
        )
      })
      .strict(
        'This tool changes only the steps, duration and intensity. Nothing was saved. Use update_planned_workout for another date, start time, sport or title, and call this tool again without them if the steps need coaching judgment too.'
      ),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({
      workout_id,
      instructions,
      duration_minutes,
      intensity,
      targeting_override
    }) => {
      const existing = await plannedWorkoutRepository.getById(workout_id, userId, {
        select: { id: true, type: true, category: true }
      })
      if (!existing) return refuseWrite({ success: false, error: 'Planned workout not found' })
      if (hasNoDuration(existing)) return refuseWrite({ success: false, error: NO_STEPS_ERROR })

      // 0. Quota Check
      await checkQuota(userId, 'generate_structured_workout')

      // Trigger adjustment task
      try {
        const queued = await enqueuePlannedWorkoutStructureAdjustment({
          userId,
          plannedWorkoutId: workout_id,
          adjustments: {
            feedback: instructions,
            durationMinutes: duration_minutes,
            intensity
          },
          targetingOverride: targeting_override || null,
          includeRunning: true,
          source: 'chat',
          quotaCheckedAtEnqueue: true
        })
        if (queued.status !== 'queued') throw new Error(queued.error)
        return {
          success: true,
          workout_id,
          run_id: queued.runId,
          generation_run_id: queued.generationRunId,
          message: queued.includesEarlier
            ? 'Workout adjustment started. It includes the earlier request that was still running.'
            : 'Workout adjustment started.'
        }
      } catch (e) {
        if (isQuotaExceededError(e)) throw e
        console.error('Failed to trigger workout adjustment:', e)
        return { success: false, error: 'Failed to start adjustment task.' }
      }
    }
  }),

  generate_planned_workout_structure: tool({
    description:
      'Generate or rebuild intervals. After creation retry only if structure_generation failed. Use patch_planned_workout_structure for minor edits.',
    inputSchema: z.object({
      workout_id: z.string(),
      targeting_override: targetingOverrideSchema.describe(
        'Optional per-workout targeting override for this generation only (does not change profile defaults).'
      )
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ workout_id, targeting_override }) => {
      const existing = await plannedWorkoutRepository.getById(workout_id, userId, {
        select: { id: true, type: true, category: true }
      })
      if (!existing) return refuseWrite({ success: false, error: 'Planned workout not found' })
      if (hasNoDuration(existing)) return refuseWrite({ success: false, error: NO_STEPS_ERROR })
      if (await findRunningAdjustment(workout_id)) {
        return refuseWrite({
          success: false,
          error:
            'An adjustment of this workout is still running, and rebuilding the steps would cancel it. Nothing was changed. Tell the athlete to ask again in a minute or two.'
        })
      }

      // 0. Quota Check
      await checkQuota(userId, 'generate_structured_workout')

      try {
        const queued = await enqueuePlannedWorkoutStructureGeneration({
          userId,
          plannedWorkoutId: workout_id,
          targetingOverride: targeting_override || null,
          source: 'chat',
          quotaCheckedAtEnqueue: true
        })
        if (queued.status !== 'queued') throw new Error(queued.error)
        return {
          success: true,
          workout_id,
          run_id: queued.runId,
          generation_run_id: queued.generationRunId,
          message: 'Structure regeneration started.'
        }
      } catch (e) {
        if (isQuotaExceededError(e)) throw e
        return { success: false, error: 'Failed to trigger regeneration.' }
      }
    }
  }),

  publish_planned_workout: tool({
    description:
      'Publish or update a planned workout to Intervals.icu. Check get_planned_workout_details first when sync_conflict or structure_generation_in_flight is true.',
    inputSchema: z.object({
      workout_id: z.string()
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ workout_id }) => {
      const result = await publishPlannedWorkoutToIntervals(userId, workout_id)
      if (!result.success) return result

      return {
        success: true,
        action: result.action,
        message: result.message,
        sync_status: 'SYNCED',
        ...(result.warnings ? { warnings: result.warnings } : {})
      }
    }
  }),

  delete_planned_workout: tool({
    description: 'Delete a planned workout from the calendar.',
    inputSchema: deletedSessionSchema(mcpContext),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async (args, options) => {
      const { assertCurrent, refused } = assertStillTheOne(options, args)
      if (refused) return refused
      try {
        const deleted = await deletePlannedWorkoutForUser(userId, args.workout_id, {
          publishedOnly: true,
          assertCurrent
        })
        return {
          success: true,
          ...remoteCopyOf(deleted),
          message:
            deleted.syncStatus || deleted.staysInIntervals
              ? deleted.message
              : 'Planned workout deleted.'
        }
      } catch (e: any) {
        if (e.statusCode === 404) return { success: false, error: 'Planned workout not found.' }
        const failure = { success: false, error: e.message || 'Failed to delete planned workout.' }
        return e.statusCode === 409 ? refuseWrite(failure) : failure
      }
    }
  }),

  delete_workout: tool({
    description: 'Delete a workout (planned or completed).',
    inputSchema: deletedSessionSchema(mcpContext),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async (args, options) => {
      const canWritePlanned = !mcpContext || mcpContext.scopes.has('planning:write')
      // Try deleting PlannedWorkout first when permitted
      if (canWritePlanned) {
        const { assertCurrent, refused } = assertStillTheOne(options, args)
        if (refused) return refused
        try {
          const deleted = await deletePlannedWorkoutForUser(userId, args.workout_id, {
            publishedOnly: true,
            assertCurrent
          })
          return {
            success: true,
            ...remoteCopyOf(deleted),
            message:
              deleted.syncStatus || deleted.staysInIntervals
                ? deleted.message
                : 'Planned workout deleted.'
          }
        } catch (e: any) {
          if (e.statusCode !== 404) {
            const failure = {
              success: false,
              error: e.message || 'Failed to delete planned workout.'
            }
            return e.statusCode === 409 ? refuseWrite(failure) : failure
          }
        }
      }
      // Not a planned workout (or planned workouts not in scope), try completed Workout
      try {
        const existingWorkout = await workoutRepository.getById(args.workout_id, userId, {
          select: { id: true, date: true, isDuplicate: true }
        })
        if (!existingWorkout) throw new Error('Workout not found')

        const deleted = await workoutRepository.delete(args.workout_id, userId)

        if (!existingWorkout.isDuplicate) {
          try {
            await recalculateStressAfterDate(
              userId,
              deleted?.recalculateFrom ?? existingWorkout.date
            )
          } catch (stressError) {
            console.error(
              '[PlanningTools] Failed to recalculate training load after workout delete:',
              stressError
            )
          }
        }

        try {
          await metabolicService.refreshFuelingPlanForWorkout(userId, existingWorkout.date)
        } catch (recalcError) {
          console.error(
            '[PlanningTools] Failed to regenerate fueling plan after completed workout delete:',
            {
              userId,
              workoutId: args.workout_id,
              date: existingWorkout.date,
              error: recalcError
            }
          )
        }
        if (deleted?.plannedWorkoutId) {
          await refreshReopenedPlanDay(
            userId,
            deleted.plannedWorkoutId,
            existingWorkout.date,
            'PlanningTools'
          )
        }
        // The copy that shows again can be on another day.
        const promotedDate = deleted?.promotedDate
        if (promotedDate && promotedDate.getTime() !== existingWorkout.date.getTime()) {
          await refreshCompletedDays(userId, [promotedDate], 'PlanningTools')
        }

        return { success: true, message: 'Completed workout deleted.' }
      } catch (e2: any) {
        return { success: false, error: e2.message || 'Failed to delete workout.' }
      }
    }
  }),

  modify_training_plan_structure: tool({
    description:
      'Modify the structure of the active training plan (add, remove, or resize training blocks). It cannot create a new plan.',
    inputSchema: z.object({
      plan_id: z.string().describe('`training_plan.id` from get_current_plan, not `plan.id`'),
      operations: z.array(
        z.object({
          type: z.enum(['ADD', 'UPDATE', 'DELETE']),
          block_id: z.string().optional().describe('Required for UPDATE and DELETE'),
          name: z.string().optional(),
          block_type: z.enum(['PREP', 'BASE', 'BUILD', 'PEAK', 'RACE', 'TRANSITION']).optional(),
          primary_focus: z.string().optional(),
          duration_weeks: z.number().int().min(1).max(12).optional(),
          order: z
            .number()
            .int()
            .optional()
            .describe(
              'Position of a new block (1 is the first). An existing block cannot be moved.'
            )
        })
      )
    }),
    needsApproval: async () => aiSettings.aiRequireToolApproval,
    execute: async ({ plan_id, operations }) => {
      // Fetch current plan structure to work with
      const plan = await trainingPlanRepository.getById(plan_id, userId, {
        include: { blocks: { orderBy: { order: 'asc' } } }
      })

      if (!plan) return refuseWrite({ success: false, error: 'Plan not found' })

      // Map AI operations to the replan-structure format
      const localBlocks = JSON.parse(JSON.stringify(plan.blocks))
      const refuse = (index: number, reason: string) => ({
        success: false,
        error: `Operation ${index + 1} (${operations[index]!.type}) ${reason} Nothing was changed. The blocks of this plan: ${plan.blocks.map((b: any) => `${b.name} (${b.id})`).join(', ') || 'none'}.`
      })

      if (operations.length === 0) {
        return { success: false, error: 'No operations were given. Nothing was changed.' }
      }

      for (const [index, op] of operations.entries()) {
        if (op.type === 'ADD') {
          if (op.order !== undefined && op.order < 1) {
            return refuse(index, 'has an invalid order: the first position is 1.')
          }
          const newBlock = {
            id: `new-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            name: op.name || 'New Phase',
            type: op.block_type || 'BASE',
            primaryFocus: op.primary_focus || 'AEROBIC_ENDURANCE',
            durationWeeks: op.duration_weeks || 4,
            order: op.order || localBlocks.length + 1
          }
          if (op.order !== undefined) {
            localBlocks.splice(op.order - 1, 0, newBlock)
          } else {
            localBlocks.push(newBlock)
          }
          continue
        }

        if (!op.block_id) return refuse(index, 'needs a block_id.')
        const position = localBlocks.findIndex((b: any) => b.id === op.block_id)
        if (position === -1) return refuse(index, `names an unknown block: "${op.block_id}".`)
        if (op.type === 'DELETE') {
          localBlocks.splice(position, 1)
          continue
        }

        const block = localBlocks[position]
        // The position it has already asks for no move
        if (op.order !== undefined && op.order !== block.order && op.order !== position + 1) {
          return refuse(index, 'moves a block, which is not possible here.')
        }
        if (!op.name && !op.block_type && !op.primary_focus && !op.duration_weeks) {
          return refuse(index, 'gives nothing to change.')
        }
        if (op.name) block.name = op.name
        if (op.block_type) block.type = op.block_type
        if (op.primary_focus) block.primaryFocus = op.primary_focus
        if (op.duration_weeks) block.durationWeeks = op.duration_weeks
      }

      // Re-assign orders
      const finalBlocks = localBlocks.map((b: any, idx: number) => ({
        ...b,
        order: idx + 1
      }))

      try {
        await planService.replanStructure(
          userId,
          plan_id,
          finalBlocks,
          plan.blocks.map(({ id, updatedAt }: any) => ({ id, updatedAt }))
        )
        return {
          success: true,
          message: 'Plan structure modified successfully.',
          proposed_structure: finalBlocks
            .map((b: any) => `${b.name} (${b.durationWeeks}w)`)
            .join(' -> ')
        }
      } catch (e: any) {
        // The other conflict, a plan that has ended, stays however often the plan is read
        if (e.statusCode === 409 && !hasPlanEnded(plan.status)) {
          return {
            success: false,
            error:
              'The blocks of this plan were changed in the meantime. Nothing was saved. Read the plan again, then make the change on its current blocks.'
          }
        }
        return { success: false, error: e.message }
      }
    }
  })
})
