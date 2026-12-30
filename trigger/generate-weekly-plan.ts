import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import { calendarDaysBetween } from '../shared/event-dates'
import {
  formatStressScore,
  getEffectiveTss,
  getStressScoreUnit,
  getTssLoad,
  WORKOUT_LOAD_SELECT
} from '../shared/training-load'
import { randomUUID } from 'node:crypto'
import './init'
import type { Prisma } from '@prisma/client'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import {
  describeGoalRaces,
  goalContextText,
  goalRaces,
  loadEventDays,
  multiDayEventGuidance
} from '../server/utils/event-schedule'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { formatAverageRecovery } from '../server/utils/average-recovery'
import { prisma } from '../server/utils/db'
import {
  BOOKED_WORKOUT_FIELDS,
  createStartTimePicker,
  isMarkedUnavailable,
  withNeighbourDays
} from '../server/utils/start-time-slots'
import {
  describeInterruptions,
  isIllOrInjured,
  isInterrupted,
  loadInterruptions,
  asksForRestWeek,
  mentionsRest,
  namesDay,
  plain
} from '../server/utils/plans/interruptions'
import { isPlannedNote } from '../shared/planned-note'
import { isRestWeek } from '../shared/rest-week'
import { namedWorkoutSport } from '../shared/workout-support-matrix'
import {
  DEFAULT_PLAN_SPORTS,
  PLAN_SPORTS,
  planSportOf,
  planSportsOf,
  textSessionRule
} from '../shared/plan-sports'
import {
  easeForRecovery,
  formatFitness,
  formatHealthEvents,
  formatLeast,
  limitsForRecovery,
  loadRecoveryState
} from '../server/utils/plans/recovery-need'
import { HEALTH_SAFETY_RULES } from '../server/utils/coach-safety'
import { describePlanRaceGap } from '../server/utils/plans/plan-span'
import { weekFocus } from '../app/utils/week-focus'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import { availabilityRepository } from '../server/utils/repositories/availabilityRepository'
import { generateTrainingContext } from '../server/utils/training-metrics'
import { userBackgroundQueue } from './queues'
import { checkQuota } from '../server/utils/quotas/engine'
import {
  getUserTimezone,
  getUserLocalDate,
  getStartOfDaysAgoUTC,
  formatUserDate,
  getEndOfDayUTC,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  formatDateUTC,
  formatStoredDay,
  toStoredDay,
  calculateAge
} from '../server/utils/date'
import {
  formatPromptWeight,
  formatPromptHeight,
  formatPromptDistance,
  formatPromptDistanceUnitRule
} from '../server/utils/ai-prompt-format'
import { describeGoalTarget } from '../server/utils/goal-target'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'
import { buildWorkoutCleanupQuery } from '../server/utils/plans/cleanup'
import { filterGoalsForContext, goalRaceDate } from '../server/utils/goal-context'
import { sortGoalsByPriority } from '../server/utils/goal-priority'
import { raceTypesOfGoal } from '../shared/race-types'
import { autoUploadPlannedWorkoutToIntervalsIfEnabled } from '../server/utils/intervals-sync'
import { processQueuedRemovals } from '../server/utils/planned-workout-service'
import { isBeingAdjusted, RUNNING_ADJUSTMENTS } from '../server/utils/structure-generation-run'
import { findRaceIds, isAthleteRace, isOwnSession } from '../server/utils/planned-sessions'
import { getPublishedEventId, PUBLISHED_EVENT_TARGETS } from '../server/utils/published-event'
import {
  DRAFT_PREVIEW,
  isPreviewOnlyPlan,
  NOT_A_DRAFT_PREVIEW,
  saveDraftWeekPreview
} from '../server/utils/plans/draft-preview'
import { hasPlanEnded } from '../server/utils/plans/ended-plan'
import { normalizeGeneratedWorkoutType } from '../server/utils/plans/workout-type'
import {
  validateGeneratedBlockWeeks,
  clampGeneratedBlockWeeks,
  FEW_FREE_DAYS,
  formatViolationsFeedback,
  countExtraLoad,
  countExtraToLimit,
  LIMIT_RESERVE,
  isCoveredByLocked,
  isFarBelowTarget,
  lacksSessions,
  leavesNoRoomForLoad,
  SHORTEST_HARD_SESSION_TSS,
  staysOverLoaded,
  type GeneratedBlockWeek,
  type WeekVolumeTarget
} from '../server/utils/plans/block-volume'
import { TSS_PER_HOUR } from '../server/utils/plans/week-targets'
import { planTargetsForPeriod } from '../server/utils/plans/period-targets'
import { namedPlanSports } from '../server/utils/plans/named-sports'
import { sessionLoad } from '../server/utils/plans/session-load'
import {
  easeAfterBreak,
  generatedWeekLimits,
  loadRecentTraining,
  weeksAhead
} from '../server/utils/plans/training-limits'
import {
  agreeingTss,
  INTENSITY_SCORES,
  SESSION_LOAD_RULE
} from '../server/utils/plans/session-intensity'

import { registerTaskHandler } from '../server/utils/task-registry'
import { getRunCreatedAt, type TaskAttemptContext } from '../server/utils/task-retry'
import { refreshStoredFuelingPlans } from '../server/utils/nutrition/refresh-stored-fueling'

const weeklyPlanSchema = {
  type: 'object',
  properties: {
    weekSummary: {
      type: 'string',
      description: 'Brief overview of the weekly plan strategy'
    },
    totalTSS: {
      type: 'number',
      description: 'Total weekly Training Stress Score'
    },
    days: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          date: {
            type: 'string',
            description: 'Date in YYYY-MM-DD format (must be within the planned week range)'
          },
          dayOfWeek: { type: 'number', description: 'Day of week (0-6)' },
          workoutType: {
            type: 'string',
            description:
              'Type of workout: Ride, Run, Gym, Swim, or Rest. DO NOT use generic terms like "Workout" or "Active Recovery". For recovery days, use "Rest" or a light "Ride"/"Run".',
            enum: [...DEFAULT_PLAN_SPORTS, 'Rest']
          },
          timeOfDay: {
            type: 'string',
            enum: ['morning', 'afternoon', 'evening'],
            description:
              'Time of day the athlete asked for. Leave it out when no instruction names one.'
          },
          title: { type: 'string', description: 'Workout title' },
          description: { type: 'string', description: 'Detailed workout description' },
          durationMinutes: { type: 'number', description: 'Duration in minutes' },
          distanceMeters: {
            type: 'number',
            description: 'Estimated distance in meters (for Run/Swim)'
          },
          targetArea: {
            type: 'string',
            description: 'Focus area for Gym workouts (e.g. Legs, Upper Body, Core)'
          },
          targetTSS: { type: 'number', description: 'Target Training Stress Score' },
          intensity: {
            type: 'string',
            enum: ['recovery', 'easy', 'moderate', 'hard', 'very_hard'],
            description: 'Workout intensity level'
          },
          location: {
            type: 'string',
            enum: ['indoor', 'outdoor', 'gym'],
            description: 'Location for the workout'
          },
          reasoningText: {
            type: 'string',
            description: 'Why this workout on this day'
          }
        },
        required: [
          'date',
          'dayOfWeek',
          'workoutType',
          'title',
          'description',
          'durationMinutes',
          'intensity',
          'reasoningText'
        ]
      }
    }
  },
  required: ['weekSummary', 'totalTSS', 'days']
}

const sportOf = (type?: string | null) => namedWorkoutSport(type) ?? type

/** The schema of an answer that can only hold the given sports and dates. */
function planSchemaFor(sports: string[], dates: string[]) {
  const days = weeklyPlanSchema.properties.days
  const workoutType = {
    type: 'string',
    description: `Type of workout: ${[...sports, 'Rest'].join(', ')}. For recovery days, use "Rest" or a light session.`,
    enum: [...sports, 'Rest']
  }
  // Around New Year a model can write the wrong year, and such a day would be left out.
  const date = { ...days.items.properties.date, enum: dates }
  const properties = { ...days.items.properties, date, workoutType }
  return {
    ...weeklyPlanSchema,
    properties: {
      ...weeklyPlanSchema.properties,
      days: { ...days, items: { ...days.items, properties } }
    }
  }
}

const instructionCheckSchema = {
  type: 'object',
  properties: {
    violations: {
      type: 'array',
      items: { type: 'string' },
      description: 'One sentence per instruction the plan breaks. Empty when it follows them all.'
    },
    hasClearViolation: {
      type: 'boolean',
      description:
        'True only when at least one violation is beyond doubt: a session that the instructions rule out by its day, sport, duration or intensity, or a session they ask for that is missing although its day can get one. False when the wording leaves room or you are unsure.'
    },
    setsLoad: {
      type: 'boolean',
      description:
        'True when the instructions ask for specific sessions, durations, volume or load. False for preferences such as time of day, sport or mood.'
    },
    asksForBigWeek: {
      type: 'boolean',
      description:
        'True only when the instructions ask for a total amount of training for the week or for more training than usual. False when they only ask for certain sessions.'
    },
    requestedDates: {
      type: 'array',
      items: { type: 'string' },
      description:
        'The dates (YYYY-MM-DD) in the generated week of the sessions that the instructions ask for one by one, such as "a 45-minute ride on Tuesday". Empty for general wishes, such as training every day.'
    },
    asksForLongRun: {
      type: 'boolean',
      description:
        'True only when the instructions ask for a long run, or for a run of a certain duration or distance that takes longer than an hour.'
    },
    wantsLess: {
      type: 'boolean',
      description:
        'True when the instructions ask for little training or give a reason for it, such as illness, tiredness, travel or little time.'
    },
    asksForRest: {
      type: 'boolean',
      description:
        'True only when the instructions ask for no training on any of the dates that can get a session, or give a reason why none of them should have one, such as illness, injury or no time to train at all. False for rest on some of the days, for less training and for anything else.'
    },
    requestedSports: {
      type: 'array',
      items: { type: 'string', enum: PLAN_SPORTS },
      description: 'The sports the instructions ask for by name. Empty when they name none.'
    }
  },
  required: [
    'violations',
    'hasClearViolation',
    'setsLoad',
    'asksForBigWeek',
    'requestedDates',
    'asksForLongRun',
    'wantsLess',
    'asksForRest',
    'requestedSports'
  ]
}

const INSTRUCTION_CHECK_TIMEOUT_MS = 60_000

/** Compares a generated week with what the athlete asked for. A failed check never fails the plan. */
async function checkAthleteInstructions(params: {
  userId: string
  userInstructions?: string
  /** Whether the words alone clearly ask for no training in the planned weeks. */
  isRestWeekByWords: boolean
  calendar: string
  /** The dates that can get a new session. */
  openDates: string[]
  /** Why the athlete has to recover first, if so. */
  recoveryReason?: string
  days: any[]
}): Promise<{
  violations: string[]
  /** Whether one of them is beyond doubt, so that the week must not be saved. */
  hasClearViolation: boolean
  setsLoad: boolean
  /** What may exceed the limits from the recent training. */
  asksForBigWeek: boolean
  requestedDates: string[]
  asksForLongRun: boolean
  /** Also true when nobody knows. */
  wantsLess: boolean
  /** Whether the athlete wants none of the open days to get a session. */
  asksForRest: boolean
  requestedSports: string[]
}> {
  const passed = {
    violations: [],
    hasClearViolation: false,
    setsLoad: false,
    asksForBigWeek: false,
    requestedDates: [],
    asksForLongRun: false,
    wantsLess: Boolean(params.userInstructions?.trim()),
    // Without an answer only clear words count, because a week of rest removes what is planned.
    asksForRest: params.isRestWeekByWords,
    requestedSports: namedPlanSports(params.userInstructions)
  }
  if (!params.userInstructions?.trim() || params.days.length === 0) return passed

  const days = params.days
    .map((d) =>
      d.workoutType === 'Rest'
        ? `- ${d.date}: Rest`
        : `- ${d.date}: ${d.workoutType}, ${d.durationMinutes} min, ${d.timeOfDay || 'any time'}, intensity ${d.intensity || 'not set'}, "${d.title}"${d.isLocked ? ' (LOCKED)' : ''}`
    )
    .join('\n')

  try {
    const result = await generateStructuredAnalysis<{
      violations?: unknown
      hasClearViolation?: unknown
      setsLoad?: unknown
      asksForBigWeek?: unknown
      requestedDates?: unknown
      asksForLongRun?: unknown
      wantsLess?: unknown
      asksForRest?: unknown
      requestedSports?: unknown
    }>(
      `Check whether this training week follows the athlete's instructions. Compare dates, weekdays, sports, durations and intensity exactly. Report only clear violations, and ignore instructions that this data cannot show. A LOCKED session cannot be changed: count it, but never report it as a violation.${params.recoveryReason ? ` The athlete has to recover first because of ${params.recoveryReason}, which goes before their instructions: rest, or a session that is easier, shorter or left out, is no violation.` : ''}

ATHLETE INSTRUCTIONS:
"${params.userInstructions}"

CALENDAR:
${params.calendar}

DATES THAT CAN GET A SESSION: ${params.openDates.join(', ') || 'none'}

GENERATED WEEK (days that are not listed are free):
${days}`,
      instructionCheckSchema,
      'flash',
      {
        userId: params.userId,
        operation: 'weekly_plan_instruction_check',
        entityType: 'WeeklyTrainingPlan',
        entityId: undefined,
        timeoutMs: INSTRUCTION_CHECK_TIMEOUT_MS,
        maxRetries: 0
      }
    )
    const violations = Array.isArray(result?.violations)
      ? result.violations.filter((v): v is string => typeof v === 'string' && !!v.trim())
      : []
    const asksForRest =
      typeof result?.asksForRest === 'boolean' ? result.asksForRest : passed.asksForRest
    return {
      violations,
      hasClearViolation: violations.length > 0 && result?.hasClearViolation === true,
      setsLoad: result?.setsLoad === true,
      asksForBigWeek: result?.asksForBigWeek === true,
      requestedDates: Array.isArray(result?.requestedDates) ? result.requestedDates : [],
      asksForLongRun: result?.asksForLongRun === true,
      wantsLess: asksForRest || result?.wantsLess !== false,
      asksForRest,
      requestedSports: Array.isArray(result?.requestedSports) ? result.requestedSports : []
    }
  } catch (error) {
    logger.warn('Could not check the generated week against the instructions', { error })
    return passed
  }
}

/** The draft was activated, or its activation was undone, after its week was requested. */
const SETTLED_FIELDS = {
  completed: true,
  completionStatus: true,
  completedWorkouts: {
    where: { isDuplicate: false },
    orderBy: { date: 'asc' },
    select: {
      id: true,
      date: true,
      title: true,
      type: true,
      durationSec: true,
      distanceMeters: true,
      ...WORKOUT_LOAD_SELECT
    }
  }
} satisfies Prisma.PlannedWorkoutSelect

const WEEK_WORKOUT_FIELDS = {
  id: true,
  externalId: true,
  date: true,
  title: true,
  description: true,
  type: true,
  durationSec: true,
  distanceMeters: true,
  tss: true,
  targetArea: true,
  startTime: true,
  managedBy: true,
  category: true,
  trainingWeekId: true,
  structureGenerationRuns: RUNNING_ADJUSTMENTS,
  ...SETTLED_FIELDS
} satisfies Prisma.PlannedWorkoutSelect

type Settleable = {
  completed: boolean | null
  completionStatus: string | null
  completedWorkouts?: unknown[]
}
const isCompleted = (w: Settleable) =>
  Boolean(w.completed || w.completionStatus === 'COMPLETED' || w.completedWorkouts?.length)
const isSettled = (w: Settleable) => isCompleted(w) || w.completionStatus === 'SKIPPED'
/** A note can be completed too, but it takes no training day. */
const isSettledSession = (w: Settleable & Parameters<typeof isPlannedNote>[0]) =>
  isSettled(w) && !isPlannedNote(w)
const daysOf = (workouts: Array<{ date: Date }>) =>
  new Set(workouts.map((w) => formatDateUTC(w.date)))

const PLAN_CHANGED_RESULT = { success: false, skipped: true, reason: 'PLAN_CHANGED' }
const NO_DAYS_LEFT_RESULT = { success: false, reason: 'NO_DAYS_LEFT' }
const PLAN_ENDED_RESULT = { success: false, skipped: true, reason: 'PLAN_ENDED' }
const SUPERSEDED_RESULT = { success: false, skipped: true, reason: 'SUPERSEDED' }
const UNUSABLE_RESULT = { success: false, reason: 'NO_WORKOUTS_GENERATED' }

/** From this load on, training beside the plan takes a part of the week: no commute, no stroll. */
const MIN_EXTRA_TSS = 25
/** A race can shorten the training of the two weeks before it. */
const TAPER_DAYS = 14

export async function runGenerateWeeklyPlan(payload: {
  userId: string
  startDate?: Date | string
  daysToPlan?: number
  userInstructions?: string
  trainingWeekId?: string
  anchorWorkoutIds?: string[]
  /** Asked for in the chat, which promises to keep every recommendation that the athlete accepted. */
  keepsAccepted?: boolean
  /** The plan that the week belonged to when it was requested. */
  planId?: string
  /** The days (YYYY-MM-DD) that the week had when it was requested. */
  weekDays?: { start: string; end: string }
  /** Whether a preview of a draft was requested. Only such a run saves one, and nothing else. */
  preview?: boolean
  /** First YYYY-MM-DD that may receive a new workout. */
  planFromDate?: string
  /** ISO time of the athlete's request. An answer to an older one replaces no newer schedule. */
  requestedAt?: string
}) {
  const { userId, userInstructions, trainingWeekId, anchorWorkoutIds, planFromDate } = payload
  const daysToPlan =
    typeof payload.daysToPlan === 'number' && Number.isFinite(payload.daysToPlan)
      ? payload.daysToPlan
      : 7

  logger.log('Starting weekly plan generation', {
    userId,
    startDate: payload.startDate,
    daysToPlan,
    userInstructionsChars: userInstructions?.length ?? 0,
    trainingWeekId,
    anchorWorkoutIds
  })

  // Check Quota
  try {
    await checkQuota(userId, 'weekly_plan_generation')
  } catch (quotaError: any) {
    if (quotaError.statusCode === 429) {
      logger.warn('Weekly plan generation quota exceeded', { userId })
      return { success: false, reason: 'QUOTA_EXCEEDED' }
    }
    throw quotaError
  }

  const timezone = await getUserTimezone(userId)
  const aiSettings = await getUserAiSettings(userId)

  logger.log('Using AI settings', {
    model: aiSettings.aiModelPreference,
    persona: aiSettings.aiPersona
  })

  // startDate is a calendar day (YYYY-MM-DD or UTC midnight) or an instant, which is read as the
  // athlete's local day. Without a valid one the week of the athlete's today is planned.
  const parsedStartDate = payload.startDate ? new Date(payload.startDate) : null
  const startDay =
    parsedStartDate && !Number.isNaN(parsedStartDate.getTime())
      ? toStoredDay(parsedStartDate, timezone)
      : getUserLocalDate(timezone)

  // The planned days as UTC-midnight calendar dates: seven are the calendar week, from its Monday,
  // and any other number starts on the day itself.
  let calendarStart = new Date(startDay)
  if (daysToPlan === 7) {
    calendarStart.setUTCDate(calendarStart.getUTCDate() - ((calendarStart.getUTCDay() + 6) % 7))
  }
  let calendarEnd = new Date(calendarStart)
  calendarEnd.setUTCDate(calendarEnd.getUTCDate() + (daysToPlan - 1))
  let effectiveDaysToPlan = daysToPlan

  // Read once, so that the week, its plan and the kind of run can't disagree later on.
  const weekWithPlan = {
    block: {
      include: {
        plan: {
          include: {
            goal: {
              include: { events: { where: { userId }, select: { date: true, endDate: true } } }
            },
            blocks: { select: { startDate: true, durationWeeks: true } }
          }
        }
      }
    }
  } as const
  const plannedWeek = trainingWeekId
    ? await prisma.trainingWeek.findUnique({
        where: { id: trainingWeekId },
        include: weekWithPlan
      })
    : null
  // The week of a draft is only shown in the draft; the live calendar stays as it is.
  let isPreview = false
  if (trainingWeekId) {
    if (!plannedWeek) {
      logger.warn('The planned week no longer exists, skipping generation', { trainingWeekId })
      return PLAN_ENDED_RESULT
    }
    const { plan: masterPlan } = plannedWeek.block
    if (hasPlanEnded(masterPlan.status)) {
      logger.log('The plan of this week has ended, skipping generation', { trainingWeekId })
      return PLAN_ENDED_RESULT
    }
    isPreview = payload.preview ?? isPreviewOnlyPlan(masterPlan)
    if (
      isPreviewOnlyPlan(masterPlan) !== isPreview ||
      (payload.planId && masterPlan.id !== payload.planId)
    ) {
      logger.warn('The plan changed since this week was requested, skipping generation', {
        trainingWeekId
      })
      return PLAN_CHANGED_RESULT
    }
    calendarStart = new Date(formatDateUTC(plannedWeek.startDate))
    calendarEnd = new Date(formatDateUTC(plannedWeek.endDate))
    const { weekDays } = payload
    if (
      weekDays &&
      (weekDays.start !== formatDateUTC(calendarStart) ||
        weekDays.end !== formatDateUTC(calendarEnd))
    ) {
      logger.warn('The week has moved to other days since it was requested, skipping generation', {
        trainingWeekId,
        weekDays
      })
      return PLAN_CHANGED_RESULT
    }
    effectiveDaysToPlan =
      Math.round((calendarEnd.getTime() - calendarStart.getTime()) / 86400000) + 1
  }

  // Weeks of older plans can start at a time of day, also on the last day.
  const startsBy = (day: Date) => ({ startDate: { lt: new Date(day.getTime() + 86400000) } })

  // Without a requested week, the sessions go to the weeks of the active plan on their days: the one
  // that covers them all, or several, as the weeks of a plan need not start on a Monday.
  const findActiveWeeks = async () => {
    const ofActivePlan = { block: { plan: { userId, status: 'ACTIVE' } } }
    const covering = await prisma.trainingWeek.findFirst({
      where: { ...ofActivePlan, startDate: { lte: calendarStart }, endDate: { gte: calendarEnd } },
      include: weekWithPlan
    })
    if (covering) return [covering]
    return prisma.trainingWeek.findMany({
      where: { ...ofActivePlan, ...startsBy(calendarEnd), endDate: { gte: calendarStart } },
      orderBy: { startDate: 'asc' },
      include: weekWithPlan
    })
  }
  const activeWeeks = trainingWeekId ? [] : await findActiveWeeks()
  // Plan weeks only set the targets when they hold every one of the days.
  const planWeeks = plannedWeek
    ? [plannedWeek]
    : planTargetsForPeriod(activeWeeks, calendarStart, calendarEnd)
      ? activeWeeks
      : []

  // What the athlete did or left out on past days stays, so only the rest of a live week is planned.
  let firstPlannedDay = [
    formatDateUTC(calendarStart),
    planFromDate ?? '',
    isPreview ? '' : formatDateUTC(getUserLocalDate(timezone))
  ].reduce((latest, date) => (date > latest ? date : latest))
  // An open session of today can still be done, also when new ones start tomorrow.
  const missedBefore = () => [firstPlannedDay, formatDateUTC(getUserLocalDate(timezone))].sort()[0]!
  if (firstPlannedDay > formatDateUTC(calendarEnd)) {
    logger.log('This week has no days left to plan, skipping generation', { trainingWeekId })
    return NO_DAYS_LEFT_RESULT
  }
  const hasPastDays = firstPlannedDay > formatDateUTC(calendarStart)

  // PlannedWorkout, Wellness and WeeklyTrainingPlan dates are calendar days: compare them with
  // calendarStart and calendarEnd. Completed workouts are instants: use the aligned boundaries.
  const alignedWeekStart = getStartOfLocalDateUTC(timezone, formatDateUTC(calendarStart))
  // Plans saved before CW-1244 can carry the day before as their start, with the right end.
  const planOfThisWeek = {
    userId,
    ...NOT_A_DRAFT_PREVIEW,
    OR: [
      { weekStartDate: calendarStart },
      ...(effectiveDaysToPlan === 7
        ? [
            {
              weekStartDate: new Date(calendarStart.getTime() - 86400000),
              weekEndDate: calendarEnd
            }
          ]
        : [])
    ]
  }
  const alignedWeekEndUTC = getEndOfLocalDateUTC(timezone, formatDateUTC(calendarEnd))

  logger.log('Week boundaries calculated (Timezone Aware)', {
    timezone,
    weekStart: alignedWeekStart.toISOString(),
    weekEnd: alignedWeekEndUTC.toISOString(),
    localStart: formatDateUTC(calendarStart),
    localEnd: formatDateUTC(calendarEnd),
    daysToPlan: effectiveDaysToPlan
  })

  // Fetch user data
  const [
    user,
    availability,
    recentWorkouts,
    recentWellness,
    currentPlan,
    athleteProfile,
    rawActiveGoals,
    existingPlannedWorkouts,
    sportSettings
  ] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        ftp: true,
        weight: true,
        weightUnits: true,
        weightSourceMode: true,
        height: true,
        heightUnits: true,
        maxHr: true,
        lthr: true,
        dob: true,
        sex: true,
        language: true,
        distanceUnits: true,
        defaultWorkoutStartTime: true
      }
    }),
    availabilityRepository.getFullSchedule(userId),
    workoutRepository.getForUser(userId, {
      startDate: getStartOfDaysAgoUTC(timezone, 13), // The last 14 days, today included
      endDate: getEndOfDayUTC(timezone, new Date()), // Also what was done in the running week
      limit: 20,
      orderBy: { date: 'desc' },
      includeDuplicates: false
    }),
    // The last 7 days up to today, also while the rest of the running week is planned again.
    wellnessRepository.getForUser(userId, {
      startDate: new Date(getUserLocalDate(timezone).getTime() - 6 * 86400000),
      endDate: getUserLocalDate(timezone),
      limit: 7,
      orderBy: { date: 'desc' }
    }),
    prisma.weeklyTrainingPlan.findFirst({
      where: planOfThisWeek,
      orderBy: { weekStartDate: 'desc' }
    }),

    // Latest athlete profile
    prisma.report.findFirst({
      where: {
        userId,
        type: 'ATHLETE_PROFILE',
        status: 'COMPLETED'
      },
      orderBy: { createdAt: 'desc' },
      select: { analysisJson: true, createdAt: true }
    }),

    // Active goals
    prisma.goal.findMany({
      where: {
        userId,
        status: 'ACTIVE'
      },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        type: true,
        title: true,
        description: true,
        metric: true,
        currentValue: true,
        targetValue: true,
        targetDate: true,
        eventDate: true,
        eventType: true,
        priority: true,
        aiContext: true,
        events: goalRaces(userId)
      }
    }),

    // Existing planned workouts on the days of this week
    prisma.plannedWorkout.findMany({
      where: {
        userId,
        date: { gte: calendarStart, lte: calendarEnd }
      },
      orderBy: { date: 'asc' },
      select: WEEK_WORKOUT_FIELDS
    }),

    // Sport Specific Settings
    sportSettingsRepository.getByUserId(userId)
  ])
  if (user) user.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value

  if (!user) {
    throw new Error('User not found')
  }

  const activeGoals = filterGoalsForContext(
    sortGoalsByPriority(rawActiveGoals),
    timezone,
    calendarStart
  )
  const goalRaceTypes = activeGoals.flatMap(raceTypesOfGoal)

  // Calculate Age
  const userAge = calculateAge(user?.dob, timezone)

  // Split into Anchors and Context
  // A workout that the athlete completed or skipped is never replaced, so its day gets nothing new.
  // Other workouts of that day stay as well, because nothing would take their place.
  type ExistingWorkout = (typeof existingPlannedWorkouts)[number]
  const settledDays = daysOf(existingPlannedWorkouts.filter(isSettledSession))
  // With planFromDate the instructions come from the app.
  const athleteInstructions = planFromDate ? undefined : userInstructions?.trim()
  const ownRaceIds = await findRaceIds(
    prisma,
    userId,
    existingPlannedWorkouts.flatMap((w) =>
      w.managedBy === 'USER' && w.externalId ? [w.externalId] : []
    )
  )
  /** Sessions of accepted recommendations. The pages only keep those accepted after the request. */
  const findAcceptedIds = async (client: Prisma.TransactionClient) => {
    if (!payload.keepsAccepted && !payload.requestedAt) return []
    const sessions = await client.plannedWorkout.findMany({
      where: {
        userId,
        date: { gte: calendarStart, lte: calendarEnd },
        recommendations: {
          some: {
            userId,
            userAccepted: true,
            ...(!payload.keepsAccepted && { updatedAt: { gte: new Date(payload.requestedAt!) } })
          }
        }
      },
      select: { id: true }
    })
    return sessions.map(({ id }) => id)
  }
  const keptIds = new Set([...(anchorWorkoutIds ?? []), ...(await findAcceptedIds(prisma))])
  const isAnchored = (w: ExistingWorkout) => {
    const date = formatDateUTC(w.date)
    return (
      date < firstPlannedDay ||
      settledDays.has(date) ||
      isSettled(w) ||
      isOwnSession(w, ownRaceIds) ||
      isBeingAdjusted(w) ||
      keptIds.has(w.id)
    )
  }
  // The athlete can ask for another session on the day of an own one, which stays all the same.
  const isDayShared = (w: ExistingWorkout) =>
    w.managedBy === 'USER' &&
    !isSettled(w) &&
    !keptIds.has(w.id) &&
    namesDay(athleteInstructions, formatDateUTC(w.date))
  const isNotDone = (w: ExistingWorkout) =>
    !isCompleted(w) && (w.completionStatus === 'SKIPPED' || formatDateUTC(w.date) < missedBefore())
  const anchoredWorkouts = existingPlannedWorkouts.filter(isAnchored)
  // A note stays as well, but it is no session: its day can get one.
  const anchoredSessions = anchoredWorkouts.filter((w) => !isPlannedNote(w))
  const contextWorkouts = existingPlannedWorkouts.filter((w) => !isAnchored(w))

  logger.log('Workouts classified', {
    anchored: anchoredWorkouts.length,
    context: contextWorkouts.length
  })

  logger.log('Existing workouts fetched details', {
    count: existingPlannedWorkouts.length,
    workouts: existingPlannedWorkouts.map((w) => ({ date: w.date.toISOString(), id: w.id }))
  })

  logger.log('Data fetched', {
    hasUser: !!user,
    availabilityDays: availability.length,
    recentWorkoutsCount: recentWorkouts.length,
    recentWellnessCount: recentWellness.length,
    hasExistingPlan: !!currentPlan,
    hasAthleteProfile: !!athleteProfile,
    activeGoals: activeGoals.length,
    sportProfiles: sportSettings.length
  })

  // Build availability summary
  const availabilitySummary = availabilityRepository.formatForPrompt(availability)

  // Each session is listed once: a completed locked one with what was done, the others as recent.
  const lockedLoad = (w: ExistingWorkout) => {
    const done = w.completedWorkouts ?? []
    const { seconds, budgetTss } = sessionLoad(w)
    // What was done without a measured TSS has an unknown one, and not the planned one. TRIMP
    // has another unit, so it only counts for the budget below.
    const scored = done.filter(
      (workout) => getStressScoreUnit(workout) === 'TSS' && getEffectiveTss(workout) !== null
    )
    const tss =
      done.length === 0
        ? w.tss
        : scored.length
          ? scored.reduce((sum, workout) => sum + getTssLoad(workout), 0)
          : null
    const doneMeters = done.reduce((sum, workout) => sum + (workout.distanceMeters || 0), 0)
    // The athlete can have done another sport than the planned one.
    const isSubstituted =
      done.length > 0 &&
      done.every((workout) => workout.type && sportOf(workout.type) !== sportOf(w.type))
    return {
      done,
      seconds,
      tss,
      budgetTss,
      distanceMeters: done.length === 0 ? w.distanceMeters : doneMeters || null,
      description: isSubstituted ? '' : (w.description ?? ''),
      type: isSubstituted ? done[0]!.type : w.type,
      title: isSubstituted ? done.map((workout) => workout.title).join(' + ') : w.title,
      replaced: isSubstituted
        ? `, done instead of the planned ${w.type} "${w.title}" (${Math.round((w.durationSec || 0) / 60)}min)`
        : ''
    }
  }
  // A recording counts in the week of its own day, also when it completes a session of this one.
  const isOfOtherWeek = ({ date }: { date: Date }) =>
    date < alignedWeekStart || date > alignedWeekEndUTC
  const withRecordingsOfThisWeek = (w: ExistingWorkout): ExistingWorkout[] => {
    const done = w.completedWorkouts ?? []
    const here = done.filter((workout) => !isOfOtherWeek(workout))
    if (here.length === done.length) return [w]
    return here.length ? [{ ...w, completedWorkouts: here }] : []
  }
  const loadOfLocked = (workouts: ExistingWorkout[]) => {
    const sessions = workouts
      .filter((w) => !isNotDone(w))
      .flatMap(withRecordingsOfThisWeek)
      .map(lockedLoad)
      .filter((session) => session.type !== 'Rest')
    return {
      lockedMinutes: sessions.reduce((sum, s) => sum + Math.round((s.seconds || 0) / 60), 0),
      lockedTss: Math.round(sessions.reduce((sum, s) => sum + s.budgetTss, 0))
    }
  }
  /** What was done on the days of this week without being one of these locked sessions. */
  const loadExtraTraining = async (client: Prisma.TransactionClient, locked: ExistingWorkout[]) => {
    const workouts = await client.workout.findMany({
      where: {
        userId,
        isDuplicate: false,
        date: { gte: alignedWeekStart, lte: alignedWeekEndUTC }
      },
      select: { type: true, durationSec: true, plannedWorkoutId: true, ...WORKOUT_LOAD_SELECT }
    })
    const extra = { minutes: 0, tss: 0 }
    for (const workout of workouts) {
      if (locked.some(({ id }) => id === workout.plannedWorkoutId)) continue
      // Without a measured load, a walk is taken for a light one.
      if (planSportOf(workout.type) === 'Walk' && getEffectiveTss(workout) === null) continue
      const { seconds, budgetTss } = sessionLoad({
        durationSec: null,
        tss: null,
        completedWorkouts: [workout]
      })
      if (budgetTss < MIN_EXTRA_TSS) continue
      // Easy hours take no more of the week's time than their load is worth.
      extra.minutes += Math.min(seconds / 60, (budgetTss / TSS_PER_HOUR) * 60)
      extra.tss += budgetTss
    }
    return extra
  }
  const extraTraining = await loadExtraTraining(prisma, anchoredSessions)
  const describeAnchor = (w: ExistingWorkout) => {
    const { done, seconds, type, title, replaced } = lockedLoad(w)
    const load = done.map((workout) => formatStressScore(workout) ?? 'load not measured')
    const loadText = load.join(' + ') || (w.tss ? `${Math.round(w.tss)} TSS` : 'TSS unknown')
    const elsewhere = done.length && done.every(isOfOtherWeek)
    const countsThere = elsewhere
      ? `, done on ${formatUserDate(done[0]!.date, timezone)}: it counts for that week, not for this one`
      : ''
    return `- ${formatDateUTC(w.date)}: ${title} (${type}, ${Math.round((seconds || 0) / 60)}min, ${loadText})${replaced}${countsThere}`
  }
  const otherWorkouts = recentWorkouts.filter(
    (w) => !anchoredSessions.some(({ id }) => id === w.plannedWorkoutId)
  )
  const extraThisWeek = otherWorkouts.filter(
    (w) => w.date >= alignedWeekStart && w.date <= alignedWeekEndUTC
  )
  const earlierWorkouts = otherWorkouts.filter((w) => !extraThisWeek.includes(w))
  const hasUnmeasuredLoad = [
    ...anchoredSessions.flatMap((w) => w.completedWorkouts ?? []),
    ...extraThisWeek
  ].some((workout) => getEffectiveTss(workout) === null)
  const describeWorkout = (w: (typeof recentWorkouts)[number]) =>
    `${formatUserDate(w.date, timezone)}: ${w.title} (${formatStressScore(w) ?? 'TSS: N/A'}, ${Math.round(w.durationSec / 60)}min)`

  const latestHrv = recentWellness.find((w) => w.hrv != null)?.hrv
  const latestRestingHr = recentWellness.find((w) => w.restingHr != null)?.restingHr

  // Generate training context for load management
  const thirtyDaysAgo = getStartOfDaysAgoUTC(timezone, 29)
  const trainingContext = await generateTrainingContext(
    userId,
    thirtyDaysAgo,
    getEndOfDayUTC(timezone, new Date()),
    {
      includeZones: false,
      timezone,
      adjustForTodayUncompletedPlannedTSS: true
    }
  )

  // A week can be planned long in advance, so time is counted from its first day, or from today.
  const today = formatDateUTC(getUserLocalDate(timezone))
  const countdownDay = firstPlannedDay > today ? firstPlannedDay : today
  const countdownStart = countdownDay > today ? ` from ${countdownDay}` : ''
  const daysUntil = (date: Date) =>
    calendarDaysBetween(countdownDay, formatStoredDay(date, timezone))

  // Determine current training phase if a goal exists
  let phaseInstruction = ''
  const primaryGoal =
    activeGoals.find((g) => g.type === 'EVENT' && g.priority === 'HIGH') || activeGoals[0]

  // The master plan of the planned days: the requested week, or the active plan's weeks on them
  let planContext = ''
  const planTargets = planWeeks.length
    ? planTargetsForPeriod(planWeeks, calendarStart, calendarEnd)
    : null
  const [recentTraining, recoveryState] = await Promise.all([
    loadRecentTraining(userId),
    loadRecoveryState(userId, { timezone, firstDay: new Date(firstPlannedDay) })
  ])
  const recoveryNeed = recoveryState.need
  const periodDays = calendarDaysBetween(calendarStart, calendarEnd) + 1
  const weeksUntilEnd = weeksAhead(getUserLocalDate(timezone), calendarEnd)
  type PlanTargets = Record<'volumeTargetMinutes' | 'tssTarget' | 'ownTssTarget', number | null>
  /** What the plan asks of these days, or less after a break and while the athlete recovers. */
  const targetsNow = (targets: PlanTargets): PlanTargets => {
    const ease = (tssTarget: number | null) => {
      const planned = { ...targets, tssTarget }
      const afterBreak = easeAfterBreak(planned, recentTraining, {
        weeksAhead: weeksUntilEnd,
        days: periodDays
      })
      return (
        easeForRecovery(afterBreak ?? planned, recentTraining, recoveryNeed, periodDays) ??
        afterBreak
      )
    }
    const eased = ease(targets.tssTarget)
    if (!eased) return targets
    return { ...eased, ownTssTarget: ease(targets.ownTssTarget)?.tssTarget ?? null }
  }
  const easedTargets = planTargets && targetsNow(planTargets)
  const isEased = easedTargets !== planTargets
  const weekVolumeTargetMinutes = easedTargets?.volumeTargetMinutes ?? null
  const weekTssTarget = easedTargets?.tssTarget ?? null
  if (planWeeks.length) {
    const isOneWholeWeek =
      planWeeks.length === 1 &&
      formatDateUTC(planWeeks[0]!.startDate) === formatDateUTC(calendarStart) &&
      formatDateUTC(planWeeks[0]!.endDate) === formatDateUTC(calendarEnd)
    const describePlanWeek = (week: (typeof planWeeks)[number]) => `${
      isOneWholeWeek
        ? ''
        : `Plan week from ${formatDateUTC(week.startDate)} to ${formatDateUTC(week.endDate)}:\n`
    }- Plan Name: ${week.block.plan.name || week.block.plan.goal?.title || 'Custom Plan'}
- Current Block: "${week.block.name}" (${week.block.type} Phase)
- Block Focus: ${week.block.primaryFocus}
- Current Week: Week ${week.weekNumber} of ${week.block.durationWeeks} in this block.
- Week Focus: ${weekFocus(week) || 'Standard Progression'}
- Recovery Week: ${week.isRecovery ? 'Yes. Keep the volume and intensity low.' : 'No'}
- Target Weekly Volume: ${Math.round(week.volumeTargetMinutes / 60)} hours
- Target Weekly TSS: ${week.tssTarget ?? 'not set'}
`
    planContext = `
CONTEXT FROM MASTER PLAN:
${planWeeks.map(describePlanWeek).join('')}`
    if (!isOneWholeWeek) {
      planContext += `Targets for the planned days, as their share of these weeks: ${planTargets?.volumeTargetMinutes ?? 0} minutes, TSS ${planTargets?.tssTarget ?? 'not set'}\n`
    }
    if (isEased && recoveryNeed) {
      planContext += `RECOVERY FIRST: because of ${recoveryNeed.reason}, the targets above are lowered for the planned days, to ${weekVolumeTargetMinutes ? `${weekVolumeTargetMinutes} minutes, ` : ''}TSS ${weekTssTarget ?? 'not set'}. Follow the lowered ones and say in weekSummary why the week is lighter than the plan.\n`
    } else if (isEased) {
      planContext += `BACK AFTER A BREAK: two of the athlete's last weeks together had less than half of their usual training, so they are building up again. For a safe return, the targets above are lowered for the planned days, to ${weekVolumeTargetMinutes ? `${weekVolumeTargetMinutes} minutes, ` : ''}TSS ${weekTssTarget ?? 'not set'}. Follow the lowered ones, start with easy sessions and keep hard ones few and short. Say in weekSummary that the week is lighter than the plan because of those light weeks, and that the athlete can ask for the full week if they trained without recording it.\n`
    }
    const { block, weekNumber } = planWeeks[0]!
    if (block.plan.customInstructions) {
      planContext += `- Athlete's instructions for the whole plan: ${block.plan.customInstructions}\n`
    }
    // Override phase instruction with strict block context
    phaseInstruction =
      planWeeks.length === 1
        ? `\nCURRENT PHASE: ${block.type}. Focus strictly on ${block.primaryFocus}. This is Week ${weekNumber} of the block.`
        : '\nCURRENT PHASE: follow the phase and focus of each plan week on its own days.'
    const raceGap = describePlanRaceGap(
      block.plan,
      block.plan.goal,
      timezone,
      getUserLocalDate(timezone)
    )
    if (raceGap) phaseInstruction += ` ${raceGap}`
  }

  if (!phaseInstruction && primaryGoal) {
    const goalDate = primaryGoal.eventDate || primaryGoal.targetDate

    if (goalDate) {
      const weeksToGoal = Math.ceil(daysUntil(goalDate) / 7)

      // Extract phase preference from aiContext if available
      let preferredPhase = ''
      if (primaryGoal.aiContext?.includes('Phase Preference:')) {
        preferredPhase =
          primaryGoal.aiContext.split('Phase Preference:')[1]?.split('.')[0]?.trim() ?? ''
      }

      // The goal wizards stored BASE without asking, so it says nothing about the athlete.
      if (preferredPhase && preferredPhase !== 'BASE') {
        phaseInstruction = `\nUSER SPECIFIED PHASE: ${preferredPhase}. Focus the training plan strictly on this phase's objectives.`
      } else if (weeksToGoal > 12) {
        phaseInstruction = `\nRECOMMENDED PHASE: BASE. Focus on building aerobic foundation and muscular endurance.`
      } else if (weeksToGoal > 4) {
        phaseInstruction = `\nRECOMMENDED PHASE: BUILD. Focus on specificity, threshold, and race-intensity workouts.`
      } else if (weeksToGoal > 0) {
        phaseInstruction = `\nRECOMMENDED PHASE: SPECIALTY/PEAK. Focus on maximum specificity, race simulation, and tapering.`
      }
    }
  }

  // Any phase would ask for more than the athlete can take now.
  if (recoveryNeed) {
    phaseInstruction = `\nCURRENT PHASE: RECOVERY FIRST, because of ${recoveryNeed.reason}. This goes before the phase of the plan and before progress towards the goal. Targets and limits are the most that is fine, not something to reach: ${formatLeast(recoveryNeed)}. While an illness, a warning sign such as chest pain, or a bone injury is not over or not yet checked by a doctor, plan rest days only, or what is free of pain with an injury. Otherwise start with rest or very easy sessions, add no hard session (threshold, VO2 or race pace) in the first four planned days and at most one short one after them, and add no missed training. Say in weekSummary why the week is light. A hard or long session that the athlete keeps in this time stays on the calendar, but never call it an order. Where only rest days are right, say in weekSummary to skip it, otherwise to shorten it, make it easy or skip it. A race in this time is only for an athlete who is free of symptoms.`
  }

  const sportsPlan = trainingWeekId ? plannedWeek?.block.plan : activeWeeks[0]?.block?.plan
  const planSports = planSportsOf(sportsPlan?.activityTypes)
  const sports = planSports ?? DEFAULT_PLAN_SPORTS
  const recoveryTypes = [
    ...(planSports ? planSports.filter((sport) => sport !== 'Gym') : ['Ride', 'Run']),
    'Rest'
  ]
  // The plan's instructions can name another sport, which the week may then hold.
  const planInstructions = planWeeks[0]?.block.plan.customInstructions?.trim()

  // Weeks set to 0 hours among the planned days: the week asked for, else those of the live plan.
  const findRestWeeks = async (client: Prisma.TransactionClient) =>
    client.trainingWeek.findMany({
      where: {
        ...(trainingWeekId
          ? { id: trainingWeekId }
          : { block: { plan: { userId, status: 'ACTIVE' } } }),
        volumeTargetMinutes: 0,
        tssTarget: 0,
        ...startsBy(calendarEnd),
        endDate: { gte: calendarStart }
      },
      select: { startDate: true, endDate: true }
    })
  const isWithin = (date: string, weeks: Array<{ startDate: Date; endDate: Date }>) =>
    weeks.some(
      (week) => date >= formatDateUTC(week.startDate) && date <= formatDateUTC(week.endDate)
    )
  let restWeeks: Array<{ startDate: Date; endDate: Date }> = []
  if (!plannedWeek) restWeeks = await findRestWeeks(prisma)
  else if (isRestWeek(plannedWeek)) restWeeks = [plannedWeek]
  const calendarDays = Array.from({ length: effectiveDaysToPlan }, (_, day) =>
    formatDateUTC(new Date(calendarStart.getTime() + day * 86400000))
  )
  const plannedDays = calendarDays.filter((date) => date >= firstPlannedDay)
  const restDays = plannedDays.filter((date) => isWithin(date, restWeeks))
  // Nothing new goes on the days of a race. A locked workout there stays in the plan.
  const anchoredDays = daysOf(anchoredSessions.filter((w) => !isDayShared(w)))
  const sharedDays = [...daysOf(anchoredSessions.filter(isDayShared))].filter(
    (date) => date >= firstPlannedDay && !anchoredDays.has(date)
  )
  /** The model is told to keep the locked sessions in its week, so it can list one of these again. */
  const repeatsShared = (d: any) =>
    sharedDays.includes(d.date) &&
    anchoredSessions.some((w) => {
      const { seconds, tss, type, title } = lockedLoad(w)
      const isSameTitle = plain(title).trim() === plain(String(d.title ?? '')).trim()
      return (
        formatDateUTC(w.date) === d.date &&
        sportOf(type) === sportOf(d.workoutType) &&
        (!seconds || Math.round(seconds / 60) === d.durationMinutes) &&
        (isSameTitle || (tss !== null && Math.round(tss) === d.targetTSS))
      )
    })
  const eventDays = await loadEventDays(prisma, userId, calendarStart, calendarEnd)
  const raceDays = plannedDays.filter((date) => eventDays.has(date))
  // Nor on a day of illness or injury, or one without training time that the athlete did not name.
  const interruptions = await loadInterruptions(prisma, userId, calendarStart, calendarEnd)
  const illDays = plannedDays.filter((date) => isIllOrInjured(date, interruptions))
  // What the athlete says about this week goes before the instructions for the whole plan.
  const namingInstructions = [athleteInstructions, planInstructions]
  const isUnavailable = (date: string, schedule: typeof availability) =>
    isMarkedUnavailable(schedule.find((a) => a.dayOfWeek === new Date(date).getUTCDay())) &&
    !namesDay(namingInstructions, date)
  const unavailableDays = plannedDays.filter((date) => isUnavailable(date, availability))
  const closedDays = new Set([...illDays, ...unavailableDays])
  const isWeekOff = plannedDays.every(
    (date) =>
      restDays.includes(date) ||
      eventDays.has(date) ||
      closedDays.has(date) ||
      anchoredDays.has(date)
  )

  // Fixed limits, which the check of the answer below holds the week to.
  const weekLimits = limitsForRecovery(
    generatedWeekLimits(recentTraining, {
      weeksAhead: weeksUntilEnd,
      days: effectiveDaysToPlan,
      hasPlanTargets: Boolean(weekVolumeTargetMinutes || weekTssTarget)
    }),
    recentTraining,
    recoveryNeed,
    effectiveDaysToPlan
  )
  // Calculate current and target TSS values
  const currentWeeklyTSS = trainingContext.loadTrend.weeklyTSSAvg
  // 5 to 10% more than lately, or clearly less while the athlete recovers.
  const [least, most] = recoveryNeed
    ? [recoveryNeed.share - 0.2, recoveryNeed.share]
    : ([1.05, 1.1] as const)
  const targetMinTSS = Math.round(currentWeeklyTSS * least)
  const targetMaxTSS = Math.round(currentWeeklyTSS * most)
  // The plan week decides when there is one: a second range from recent load would contradict it.
  let tssTargetText = 'no recent load on record, so start conservatively'
  if (weekTssTarget)
    tssTargetText = `about ${weekTssTarget}, as set by the master plan${isEased ? ` and lowered ${recoveryNeed ? `because of ${recoveryNeed.reason}` : 'after a break'}` : ''}`
  else if (targetMaxTSS > 0) {
    tssTargetText = `${targetMinTSS} - ${targetMaxTSS}${recoveryNeed ? `, less than usual because of ${recoveryNeed.reason}` : ''}`
    // An athlete with TRIMP alone must get a target too.
    const weeklyTrimp = Math.round(trainingContext.loadTrend.weeklyTrimpAvg ?? 0)
    if (weeklyTrimp > 0) {
      tssTargetText += ` (a rough guide from the recent weekly load of ${Math.round(currentWeeklyTSS)}, of which ${weeklyTrimp} is TRIMP from heart rate and not measured TSS)`
    }
  }

  // Build athlete profile context
  let athleteContext: string
  if (athleteProfile?.analysisJson) {
    const profile = athleteProfile.analysisJson as any
    athleteContext = `
ATHLETE PROFILE (Generated ${formatUserDate(athleteProfile.createdAt, timezone)}):
${profile.executive_summary ? `Summary: ${profile.executive_summary}` : ''}

Current Fitness: ${profile.current_fitness?.status_label || 'Unknown'}
${profile.current_fitness?.key_points ? profile.current_fitness.key_points.map((p: string) => `- ${p}`).join('\n') : ''}

Training Characteristics:
${profile.training_characteristics?.training_style || 'No data'}
Strengths: ${profile.training_characteristics?.strengths?.join(', ') || 'None listed'}
Areas for Development: ${profile.training_characteristics?.areas_for_development?.join(', ') || 'None listed'}

Recovery Profile: ${profile.recovery_profile?.recovery_pattern || 'Unknown'}
${profile.recovery_profile?.key_observations ? profile.recovery_profile.key_observations.map((o: string) => `- ${o}`).join('\n') : ''}

Recent Performance Trend: ${profile.recent_performance?.trend || 'Unknown'}
${profile.recent_performance?.patterns ? profile.recent_performance.patterns.map((p: string) => `- ${p}`).join('\n') : ''}

Planning Context:
${profile.planning_context?.current_focus ? `Current Focus: ${profile.planning_context.current_focus}` : ''}
${profile.planning_context?.limitations?.length ? `Limitations: ${profile.planning_context.limitations.join(', ')}` : ''}
${profile.planning_context?.opportunities?.length ? `Opportunities: ${profile.planning_context.opportunities.join(', ')}` : ''}

Recommendations Summary:
${profile.recommendations_summary?.recurring_themes?.length ? `Themes: ${profile.recommendations_summary.recurring_themes.join('; ')}` : ''}
${profile.recommendations_summary?.action_items?.length ? `Priority Actions:\n${profile.recommendations_summary.action_items.map((a: any) => `- [${a.priority}] ${a.action}`).join('\n')}` : ''}
`
  } else {
    const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
      weight: user.weight,
      weightSourceMode: user.weightSourceMode,
      weightUnits: user.weightUnits
    })
    athleteContext = `
USER BASIC INFO:
- Age: ${userAge || 'Unknown'}
- Sex: ${user?.sex || 'Unknown'}
- Height: ${formatPromptHeight(user?.height, user?.heightUnits)}
- Global FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(effectiveWeight.value, user.weightUnits)}
- Global Max HR: ${user?.maxHr || 'Unknown'} bpm
Note: No structured athlete profile available yet. Consider generating one for better personalized planning.
`
  }

  // Add Sport Specific Settings & Thresholds
  if (sportSettings.length > 0) {
    athleteContext += '\nSPORT SPECIFIC SETTINGS & THRESHOLDS:\n'
    athleteContext +=
      'The athlete has different thresholds for different sports. Use these when planning specific activities.\n'
    for (const s of sportSettings) {
      const types = s.isDefault ? 'Fallback' : s.types.join(', ')
      athleteContext += `- **${s.name || (s.isDefault ? 'Default' : 'Sport')}** (${types}): FTP=${s.ftp || 'N/A'}W, LTHR=${s.lthr || 'N/A'}bpm, MaxHR=${s.maxHr || 'N/A'}bpm\n`

      if (s.hrZones && Array.isArray(s.hrZones)) {
        athleteContext +=
          '  * HR Zones: ' +
          s.hrZones.map((z: any) => `${z.name} (${z.min}-${z.max})`).join(', ') +
          '\n'
      }
      if (s.powerZones && Array.isArray(s.powerZones)) {
        athleteContext +=
          '  * Power Zones: ' +
          s.powerZones.map((z: any) => `${z.name} (${z.min}-${z.max})`).join(', ') +
          '\n'
      }
    }
  }

  // Add goals context
  if (activeGoals.length > 0) {
    athleteContext += `

CURRENT GOALS:
${activeGoals
  .map((g) => {
    const daysToTarget = g.targetDate ? daysUntil(g.targetDate) : null
    const raceDate = goalRaceDate(g)
    const daysToEvent = raceDate ? daysUntil(raceDate) : null

    let goalInfo = `- [${g.priority}] ${g.title} (${g.type})`
    if (g.description) goalInfo += `\n  ${g.description}`
    const goalTarget = describeGoalTarget(g, { availability, profile: user })
    if (goalTarget) goalInfo += `\n  ${goalTarget}`
    if (daysToTarget !== null)
      goalInfo += `\n  Timeline: ${daysToTarget} days remaining${countdownStart}`
    if (daysToEvent !== null)
      goalInfo += `\n  Event: ${raceTypesOfGoal(g).join(', ') || 'race'} on ${formatStoredDay(raceDate!, timezone)} (${daysToEvent} days${countdownStart})`
    goalInfo += describeGoalRaces(g, '\n  ', timezone)
    const goalContext = goalContextText(g).replace(/ ?Phase Preference: BASE\./, '')
    if (goalContext) goalInfo += `\n  Context: ${goalContext}`

    return goalInfo
  })
  .join('\n\n')}
${multiDayEventGuidance(activeGoals.flatMap((g) => g.events))}
`
  } else {
    athleteContext += `

CURRENT GOALS:
No active goals set. Plan for general fitness maintenance and improvement.
`
  }

  let remainingText = ''
  if (weekVolumeTargetMinutes) {
    const { lockedMinutes } = loadOfLocked(anchoredSessions)
    const extra = countExtraLoad(weekVolumeTargetMinutes, lockedMinutes, extraTraining.minutes)
    if (extra > 0) {
      remainingText = ` Because of those sessions, the new ones should come to about ${weekVolumeTargetMinutes - lockedMinutes - extra} minutes in total. Keep the key sessions.`
    }
  }

  const limitTexts: string[] = []
  if (weekLimits.maxMinutes && weekLimits.maxTss) {
    const { lockedMinutes, lockedTss } = loadOfLocked(anchoredSessions)
    const left = (limit: number, locked: number, extra: number, reserve: number) =>
      Math.max(0, limit - locked - countExtraToLimit(limit, locked, extra, reserve))
    limitTexts.push(
      `all new sessions together stay below ${left(weekLimits.maxMinutes, lockedMinutes, extraTraining.minutes, LIMIT_RESERVE.minutes)} minutes and ${left(weekLimits.maxTss, lockedTss, extraTraining.tss, LIMIT_RESERVE.tss)} TSS`
    )
  }
  if (weekLimits.maxRunMinutes && sports.includes('Run')) {
    limitTexts.push(`no run lasts longer than ${weekLimits.maxRunMinutes} minutes`)
  }
  const limitRule = limitTexts.length
    ? `\n   - SAFETY LIMITS from the athlete's recent training: ${limitTexts.join(', and ')}. These are no targets. Only sessions or a load that the User Instructions ask for may exceed them.`
    : ''

  const calendar = Array.from(
    { length: Math.round((calendarEnd.getTime() - calendarStart.getTime()) / 86400000) + 1 },
    (_, i) =>
      `  - ${formatDateUTC(new Date(calendarStart.getTime() + i * 86400000), 'EEEE yyyy-MM-dd')}`
  ).join('\n')

  // Build prompt
  const prompt = `You are a **${aiSettings.aiPersona}** expert endurance coach creating a personalized ${effectiveDaysToPlan}-day training plan.
Adapt your planning strategy and reasoning to match your **${aiSettings.aiPersona}** persona.
Preferred Language: ${user?.language || 'English'} (CRITICAL: ALL summaries, reasoning, and workout descriptions MUST be written in this language)
Distance Units: ${formatPromptDistanceUnitRule(user?.distanceUnits)}

${phaseInstruction}
${planContext}

ATHLETE IDENTITY:
${formatAthleteIdentity(aiSettings)}

${athleteContext}

${aiSettings.aiContext ? `USER PROVIDED CONTEXT / ABOUT ME / SPECIAL INSTRUCTIONS:\n${aiSettings.aiContext}\n` : ''}

TRAINING AVAILABILITY (when user can train):
${availabilitySummary || 'No availability set - assume flexible schedule'}

${restDays.length ? `DAYS OFF (the athlete set this week to 0 hours, add no workouts): ${restDays.join(', ')}\n\n` : ''}${raceDays.length ? `RACE DAYS (the athlete races, add no workouts): ${raceDays.join(', ')}\n\n` : ''}${
    interruptions.length
      ? `CALENDAR NOTES FOR THIS PERIOD (entered by the athlete):
${describeInterruptions(interruptions)}
SICK and INJURED days get no workout. A HOLIDAY blocks no day, but take it into account.

`
      : ''
  }${closedDays.size ? `DAYS WITHOUT WORKOUTS (ill, injured or not available, add nothing and do not move their load to other days): ${[...closedDays].sort().join(', ')}\n\n` : ''}USER INSTRUCTIONS (HIGHEST PRIORITY):
${userInstructions ? `"${userInstructions}"\n\nFollow these instructions above everything else. They override standard progression and availability constraints.` : 'No special instructions.'}

LOCKED/ANCHOR WORKOUTS (DO NOT CHANGE OR REPLACE${recoveryNeed ? '. You cannot remove them, so if an open one is too much for the athlete now, name it in weekSummary and advise to skip or shorten it' : ''}):
${
  anchoredSessions.length > 0
    ? anchoredSessions
        .map(
          (w) =>
            `${describeAnchor(w)} - ${isNotDone(w) ? 'NOT DONE. It adds no load; leave it out of your plan.' : 'KEEP THIS.'}`
        )
        .join('\n')
    : 'None'
}

CURRENT PLANNED WORKOUTS (Context - will be replaced unless anchored):
${
  contextWorkouts.length > 0
    ? contextWorkouts
        .map(
          (w) =>
            `- ${formatDateUTC(w.date)}: ${w.title} (${w.type}, ${Math.round((w.durationSec || 0) / 60)}min)`
        )
        .join('\n')
    : 'None'
}

${
  extraThisWeek.length > 0
    ? `ALREADY DONE THIS WEEK, OUTSIDE THE PLAN (do not add these to your plan):
${extraThisWeek.map((w) => `- ${describeWorkout(w)}`).join('\n')}

`
    : ''
}RECENT TRAINING (Last 14 days${extraThisWeek.length > 0 || anchoredSessions.some(isCompleted) ? ', without this week' : ''}):
${earlierWorkouts.map(describeWorkout).join(', ') || 'No recent workouts'}

RECENT RECOVERY (Last 7 days):
- Average recovery score: ${formatAverageRecovery(recentWellness)}
- Latest HRV (rMSSD): ${latestHrv ?? 'N/A'} ms
- Latest resting HR: ${latestRestingHr ?? 'N/A'} bpm
${formatFitness(recoveryState.fitness)}
${formatHealthEvents(recoveryState.events, timezone)}${HEALTH_SAFETY_RULES}
PLANNING PERIOD:
- Start: ${formatDateUTC(calendarStart)} (YYYY-MM-DD)
- End: ${formatDateUTC(calendarEnd)} (YYYY-MM-DD)
- Days to plan: ${effectiveDaysToPlan}
${hasPastDays ? `- First day for new workouts: ${firstPlannedDay}. Add nothing on earlier days.\n` : ''}- Calendar (use it to match weekday names to dates):
${calendar}

INSTRUCTIONS:
1. **PRIORITIZE USER INSTRUCTIONS**: If the user asks for specific changes (e.g., "no rides this week"), STRICTLY follow them, even if it contradicts standard training principles. Only the HEALTH AND SAFETY rules come before them.
2. **RESPECT LOCKED WORKOUTS**: You MUST include the "LOCKED/ANCHOR WORKOUTS" in your plan on their specific days. Do not add other workouts on those days${sharedDays.length ? `, except on ${sharedDays.join(', ')} if the User Instructions ask for a session besides or instead of the locked one, which stays either way. There, list only the session that is added` : ''}. Account for their TSS in the weekly total.
3. **RESPECT AVAILABILITY**: Do not schedule workouts on days marked as "rest day" or conflicting with time slots unless the User Instructions explicitly override this.
4. **WORKOUT TYPES**:
   - USE ONLY: ${[...sports, 'Rest'].join(', ')}.${planSports ? ' The athlete chose these sports for the plan. Use another one only when the instructions of the athlete ask for it.' : ''}${textSessionRule(sports)}
   - **DO NOT USE**: "Workout", "Active Recovery", or other generic types. Map recovery sessions to a light ${recoveryTypes.map((type) => `"${type}"`).join(' or ')}.
   - "Gym" means strength training.
   - Set timeOfDay only when the athlete's instructions ask for a time of day.
5. **PROGRESSION**:
   - If User Instructions are absent/minimal, ${recoveryNeed ? 'keep the week light, as the current phase says' : 'aim for progressive overload based on the current phase'}.
   - Weekly TSS target: ${tssTargetText} (unless overridden by instructions). The targetTSS of all days, kept workouts included, must add up to it${extraThisWeek.length > 0 ? ', less the load of the sessions already done this week outside the plan' : ''}.${remainingText}${hasUnmeasuredLoad ? ' The load of some sessions done this week was not measured: allow for it by their duration, and state no TSS for them.' : ''}${hasPastDays ? ' The days before the first day for new workouts count with what was done, and an open session of today with what is planned. Do not move the load they missed to the remaining days.' : ''}${limitRule}
   - ${SESSION_LOAD_RULE}
   - Do not state a total TSS or total duration in weekSummary.
6. **INTENSITY DISTRIBUTION**:
   - Keep the week polarized or pyramidal unless user constraints dictate otherwise.
   - Avoid stacking hard days back-to-back unless explicitly requested.
   - Place key sessions where recovery before/after is feasible.
7. **RECOVERY MANAGEMENT**:
   - Use recovery markers and recent load to reduce volume/intensity when risk is elevated.
   - Ensure at least one clear low-stress day after very hard sessions.
8. **SESSION QUALITY**:
   - Each workout should have a clear objective (recovery, endurance, threshold, VO2, strength, race-specific).
   - Avoid generic filler workouts with no clear purpose.
9. **CONTEXT**: Consider the "Current Planned Workouts" to understand what the user is replacing or modifying.
10. **MULTI-SPORT THRESHOLDS**: When planning a specific sport (e.g. Run), refer to the sport-specific FTP/LTHR if provided in the context.${
    goalRaceTypes.includes('Social Ride') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('social ride'))
      ? '\n11. **Social Ride**: Prioritize "Mental Freshness" and "Aerobic Base" over "Intensity". These should be low-intensity, community-focused rides.'
      : ''
  }${
    goalRaceTypes.includes('Cyclotour') ||
    existingPlannedWorkouts.some(
      (w) =>
        w.title?.toLowerCase().includes('cyclotour') || w.title?.toLowerCase().includes('toertocht')
    )
      ? '\n12. **Cyclotour (Toertocht)**: Treat these as "Priority B or C" events. They require a mini-taper (2-3 days of reduced volume/intensity leading up to the event) and a focused fueling plan due to their long duration, even if they aren\'t competitive races.'
      : ''
  }${
    goalRaceTypes.includes('Criterium') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('criterium'))
      ? '\n13. **Criterium**: Prioritize anaerobic capacity, high-intensity intervals (VO2 Max), and repeated sprint efforts. Focus on repeatability.'
      : ''
  }${
    goalRaceTypes.includes('Time Trial') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('time trial'))
      ? '\n14. **Time Trial**: Focus on sustained threshold power (FTP), steady-state intervals, and pacing discipline.'
      : ''
  }${
    goalRaceTypes.includes('Road Race') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('road race'))
      ? '\n15. **Road Race**: Emphasize aerobic volume, sweet spot endurance, and the ability to handle repeatable surges.'
      : ''
  }${
    goalRaceTypes.includes('Gran Fondo') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('gran fondo'))
      ? '\n16. **Gran Fondo**: Prioritize muscular endurance (low cadence work), long climbs, and overall aerobic durability.'
      : ''
  }

Create a structured${recoveryNeed ? '' : ', progressive'} plan for the next ${effectiveDaysToPlan} days.
Maintain your **${aiSettings.aiPersona}** persona throughout the plan's reasoning and descriptions.`

  logger.log(`Generating plan with Gemini (${aiSettings.aiModelPreference})`)

  logger.log('Prompt sent to AI', {
    promptChars: prompt.length,
    userInstructionsChars: userInstructions?.length ?? 0
  })

  // Instructions can ask for a sport that the plan does not have. Those for this week are checked
  // against the answer below.
  const planInstructionSports = namedPlanSports(planInstructions)
  const planSchema = planSchemaFor(
    [...new Set([...sports, ...(athleteInstructions ? PLAN_SPORTS : planInstructionSports)])],
    // Days that are over too: the model repeats their sessions, and those are left out below.
    calendarDays
  )
  // A run takes one unit of the allowance, so a corrective retry is not counted.
  const generatePlan = (promptText: string, counted = true) =>
    generateStructuredAnalysis(promptText, planSchema, aiSettings.aiModelPreference, {
      userId,
      operation: 'weekly_plan_generation',
      entityType: 'WeeklyTrainingPlan',
      // Lets the activation of a draft see that its preview was generated.
      entityId: trainingWeekId,
      counted
    })

  // With every day off or taken there is nothing to ask. The run still removes what was generated before.
  let plan: any = isWeekOff
    ? { weekSummary: '', totalTSS: 0, days: [] }
    : await generatePlan(prompt)

  // Validate the generated week against the plan week's volume budget (when linked)
  // and duration sanity bounds. One corrective retry, then deterministic clamping,
  // mirroring generate-training-block. (CW-319)
  const daysToBlockWeek = (days: any[]): GeneratedBlockWeek => ({
    weekNumber: 1,
    workouts: days.map((d: any) => ({
      day: d,
      dayOfWeek: new Date(d.date).getUTCDay(),
      title: d.title,
      type: d.workoutType,
      durationMinutes: d.durationMinutes,
      intensity: d.intensity,
      tssEstimate: d.targetTSS,
      description: d.description,
      distanceMeters: d.distanceMeters,
      reasoningText: d.reasoningText
    }))
  })
  // What is locked stays on the calendar as it is, whatever the model says about those days.
  const toLockedDays = (workouts: ExistingWorkout[]) =>
    workouts
      .filter((w) => !isNotDone(w))
      .map((w) => {
        const { seconds, tss, type, title, description, distanceMeters } = lockedLoad(w)
        return {
          date: formatDateUTC(w.date),
          dayOfWeek: w.date.getUTCDay(),
          workoutType: type === 'WeightTraining' ? 'Gym' : type,
          title,
          description,
          durationMinutes: Math.round((seconds || 0) / 60),
          distanceMeters,
          targetTSS: tss ?? undefined,
          reasoningText: ''
        }
      })
  const lockedDays = toLockedDays(anchoredSessions)
  const freeDays = plannedDays.filter(
    (date) =>
      !anchoredDays.has(date) &&
      !restDays.includes(date) &&
      !eventDays.has(date) &&
      !closedDays.has(date)
  )
  const freeDaysOfWeek = freeDays.map((date) => new Date(date).getUTCDay())
  const allowsRest =
    // Rest is a good answer then, and the lowered target the most that is fine.
    recoveryNeed?.isRestFine ||
    hasPastDays ||
    raceDays.length > 0 ||
    plannedDays.some((date) => isInterrupted(date, interruptions)) ||
    mentionsRest(planInstructions) ||
    freeDaysOfWeek.every((day) =>
      isMarkedUnavailable(availability.find((a: any) => a.dayOfWeek === day))
    )
  const withTakenLoad = (
    target: WeekVolumeTarget,
    locked: ReturnType<typeof loadOfLocked>,
    extra: typeof extraTraining
  ): WeekVolumeTarget => ({
    ...target,
    ...locked,
    extraMinutes: target.maxMinutes
      ? countExtraToLimit(
          target.maxMinutes,
          locked.lockedMinutes,
          extra.minutes,
          LIMIT_RESERVE.minutes
        )
      : countExtraLoad(target.volumeTargetMinutes, locked.lockedMinutes, extra.minutes),
    extraTss: target.maxTss
      ? countExtraToLimit(target.maxTss, locked.lockedTss, extra.tss, LIMIT_RESERVE.tss)
      : countExtraLoad(target.tssTarget ?? null, locked.lockedTss, extra.tss)
  })
  /** What the instructions change about the limits, once they are read. */
  const wishes: Partial<WeekVolumeTarget> = {}
  const toWeekTargets = (minutes: number | null, tss: number | null): WeekVolumeTarget[] => [
    withTakenLoad(
      {
        weekNumber: 1,
        volumeTargetMinutes: minutes,
        tssTarget: tss,
        allowedDaysOfWeek: freeDaysOfWeek,
        // What the athlete wrote about themselves only counts where no target speaks for training.
        allowsRest: allowsRest || (!minutes && !tss && mentionsRest(aiSettings.aiContext)),
        ...weekLimits,
        ...wishes
      },
      loadOfLocked(anchoredSessions),
      extraTraining
    )
  ]
  const weekTargets = toWeekTargets(weekVolumeTargetMinutes, easedTargets?.ownTssTarget ?? null)
  const breaksBudget = (targets: WeekVolumeTarget[]) =>
    staysOverLoaded([daysToBlockWeek(newDays)], targets)

  const honestTss = (d: any) => agreeingTss({ ...d, type: d.workoutType, tss: d.targetTSS })
  const raisedTss = (d: any) => {
    const tss = honestTss(d)
    return tss !== undefined && tss > d.targetTSS ? tss : d.targetTSS
  }
  // Only the days that can get a new session count towards the week, next to the locked ones.
  const newDaysOf = (answer: any): any[] =>
    Array.isArray(answer?.days)
      ? answer.days
          .filter(
            (d: any) =>
              plannedDays.includes(d?.date) &&
              !anchoredDays.has(d.date) &&
              !restDays.includes(d.date) &&
              !eventDays.has(d.date) &&
              !repeatsShared(d) &&
              // A rest entry is no session.
              (d.workoutType === 'Rest' || !closedDays.has(d.date))
          )
          // The checks below need the true load. One that is too high is for them to refuse.
          .map((d: any) => ({ ...d, targetTSS: raisedTss(d) }))
      : []
  let newDays: any[] = []
  const setNewDays = (days: any[]) => {
    newDays = days
    ;(plan as any).days = [...lockedDays, ...days].sort((a, b) => a.date.localeCompare(b.date))
  }
  const hasAnswer = Array.isArray(plan?.days) && plan.days.length > 0
  setNewDays(newDaysOf(plan))
  const clampDays = (targets: WeekVolumeTarget[]) => {
    const { weeks, adjustments } = clampGeneratedBlockWeeks([daysToBlockWeek(newDays)], targets)
    // A small budget can leave out some of the days.
    setNewDays(
      (weeks[0]?.workouts ?? []).map((clamped: any) =>
        Object.assign(clamped.day, {
          title: clamped.title,
          description: clamped.description,
          reasoningText: clamped.reasoningText,
          durationMinutes: clamped.durationMinutes,
          distanceMeters: clamped.distanceMeters,
          targetTSS: clamped.tssEstimate
        })
      )
    )
    return adjustments.length
  }
  // "Week 4 off" counts only for that week, numbered in its block or in the whole plan
  const numbersOf = ({ block, weekNumber }: (typeof planWeeks)[number]) => [
    weekNumber,
    (block.plan.blocks ?? [])
      .filter((other) => other.startDate < block.startDate)
      .reduce((sum, other) => sum + other.durationWeeks, weekNumber)
  ]
  const isRestWeekByWords = planWeeks.length
    ? planWeeks.every((week) => asksForRestWeek(athleteInstructions, numbersOf(week)))
    : asksForRestWeek(athleteInstructions)
  const checkInstructions = (days: any[]) =>
    checkAthleteInstructions({
      userId,
      userInstructions: athleteInstructions,
      isRestWeekByWords,
      calendar,
      openDates: freeDays,
      recoveryReason: recoveryNeed?.reason,
      days: [
        ...lockedDays.map((d) => ({ ...d, isLocked: true })),
        ...days.map((d) => ({ ...d, isLocked: false }))
      ].sort((a, b) => a.date.localeCompare(b.date))
    })
  const instructionCheck = await checkInstructions(newDays)
  let breaksInstructions = instructionCheck.hasClearViolation
  // An athlete who asks for certain sessions or a certain load decides over the week's budget.
  const setsLoad = instructionCheck.setsLoad && !recoveryNeed
  if (setsLoad) {
    weekTargets[0]!.volumeTargetMinutes = null
    weekTargets[0]!.tssTarget = null
  }
  // The limits only make way for a wish that is about them.
  // A wish for more doesn't make an ill or worn-out athlete ready for it.
  const wantsBigWeek = instructionCheck.asksForBigWeek && !recoveryNeed
  if (wantsBigWeek) {
    Object.assign(wishes, { maxMinutes: undefined, maxTss: undefined })
    if (planTargets && !setsLoad) {
      Object.assign(
        weekTargets[0]!,
        toWeekTargets(planTargets.volumeTargetMinutes, planTargets.ownTssTarget)[0]
      )
    }
  }
  if (instructionCheck.asksForRest) wishes.allowsRest = true
  if (instructionCheck.asksForLongRun && !recoveryNeed) wishes.maxRunMinutes = undefined
  wishes.requestedDaysOfWeek = freeDays
    .filter((date) => instructionCheck.requestedDates.includes(date))
    .map((date) => new Date(date).getUTCDay())
  Object.assign(weekTargets[0]!, wishes)

  const isOffPlan = (d: any) =>
    planSports !== null &&
    !planInstructionSports.includes(d.workoutType) &&
    d.workoutType !== 'Rest' &&
    !planSports.includes(d.workoutType) &&
    !instructionCheck.requestedSports.includes(d.workoutType)
  const hasSessions = () => newDays.some((d) => d.workoutType !== 'Rest')
  // Every day that can get a session has an own one: nothing beside them is a full answer.
  const isFilledByOwn = hasAnswer && freeDays.every((date) => sharedDays.includes(date))
  const isEmpty = (days: any[]) =>
    !isWeekOff && !isFilledByOwn && lacksSessions(daysToBlockWeek(days), weekTargets[0]!)

  // Weeks that are short on purpose have no smallest load.
  const daysToRace = activeGoals
    .flatMap((goal) => [goalRaceDate(goal), ...(goal.events ?? []).map((race) => race.date)])
    .flatMap((date) =>
      date ? [calendarDaysBetween(formatDateUTC(calendarEnd), formatStoredDay(date, timezone))] : []
    )
  const isShortWeek =
    recoveryNeed !== null ||
    isWeekOff ||
    freeDaysOfWeek.length <= FEW_FREE_DAYS ||
    restDays.length > 0 ||
    eventDays.size > 0 ||
    interruptions.length > 0 ||
    planWeeks.some(
      (week) => week.isRecovery || ['PEAK', 'RACE', 'TRANSITION'].includes(week.block.type)
    ) ||
    daysToRace.some((days) => days >= 0 && days <= TAPER_DAYS)
  const availableMinutes = freeDaysOfWeek.reduce((sum, day) => {
    const slots = availability.find((a) => a.dayOfWeek === day)?.slots
    if (!Array.isArray(slots) || slots.length === 0) return Infinity
    return slots.reduce<number>((total, slot: any) => total + (Number(slot?.duration) || 0), sum)
  }, 0)
  const isIncomplete = (days: any[]) =>
    !isShortWeek &&
    !isFilledByOwn &&
    isFarBelowTarget(daysToBlockWeek(days), weekTargets[0]!, availableMinutes)
  const minutesOf = (days: any[]) => days.reduce((sum, d) => sum + (d.durationMinutes || 0), 0)

  // Locked sessions alone can take the whole budget, so that nothing new fits in.
  // Next to a limit, a short but hard session may not fit either. Where there is room, the load of
  // the answer was a mistake, and it must not replace the schedule.
  let isEmptiedByLimit = false
  let isEmptiedByMistake = false
  const isFilledByLocked = () =>
    hasAnswer && (isEmptiedByLimit || isCoveredByLocked(weekTargets[0]!)) && !hasSessions()
  let volumeViolations = validateGeneratedBlockWeeks([daysToBlockWeek(newDays)], weekTargets)
  if (
    volumeViolations.length > 0 ||
    instructionCheck.violations.length > 0 ||
    newDays.some(isOffPlan) ||
    isEmpty(newDays) ||
    isIncomplete(newDays)
  ) {
    logger.warn('Generated week breaks its budget or the instructions, retrying with feedback', {
      violations: volumeViolations.map((v) => v.kind),
      instructionViolationCount: instructionCheck.violations.length,
      offPlanCount: newDays.filter(isOffPlan).length,
      isEmpty: isEmpty(newDays),
      isIncomplete: isIncomplete(newDays)
    })

    const feedback = [
      volumeViolations.length > 0 ? formatViolationsFeedback(volumeViolations) : '',
      instructionCheck.violations.length > 0
        ? `YOUR PREVIOUS RESPONSE DID NOT FOLLOW THE USER INSTRUCTIONS:\n${instructionCheck.violations.map((v) => `- ${v}`).join('\n')}\n\nRegenerate the FULL week and follow every user instruction exactly.`
        : '',
      newDays.some(isOffPlan)
        ? `YOUR PREVIOUS RESPONSE USED SPORTS THAT ARE NOT PART OF THE PLAN. Regenerate the FULL week with ${planSports!.join(', ')} only, unless the instructions of the athlete ask for another sport.`
        : '',
      isEmpty(newDays)
        ? 'YOUR PREVIOUS RESPONSE HAD NO TRAINING SESSION ON A DAY THAT CAN GET ONE. Regenerate the FULL week with sessions that add up to the weekly target.'
        : isIncomplete(newDays)
          ? 'YOUR PREVIOUS RESPONSE WAS INCOMPLETE: its sessions on the days that can get one stay far below the weekly target. Regenerate the FULL week, with every date inside the planning period, and come close to the target unless the instructions of the athlete ask for less.'
          : ''
    ].filter(Boolean)
    // The first plan can be usable, so a failed retry must not cost the athlete the whole run.
    const retryPlan = await generatePlan([prompt, ...feedback].join('\n\n'), false).catch(
      (error) => {
        logger.warn('Corrective retry failed, keeping the first plan', { error })
        return null
      }
    )
    const retryDays = newDaysOf(retryPlan)
    const isUsable = (days: any[]) => !isEmpty(days) && !isIncomplete(days)
    // The second answer can be light because it does what the first one was refused for.
    const isLightAsAsked =
      instructionCheck.violations.length > 0 && instructionCheck.wantsLess && !isEmpty(retryDays)
    // Where the athlete's own sessions fill the week, adding nothing to them can be the correction.
    const isOwnWeekKept =
      isFilledByOwn && breaksInstructions && (retryPlan as any)?.days?.length > 0
    if (
      (retryDays.length > 0 || isOwnWeekKept) &&
      (isUsable(retryDays) ||
        isLightAsAsked ||
        (!isUsable(newDays) && minutesOf(retryDays) >= minutesOf(newDays)))
    ) {
      const retryCheck = await checkInstructions(retryDays.filter((d) => !isOffPlan(d)))
      // Of two answers, one that the athlete did not rule out is better than a corrected one.
      if (!retryCheck.hasClearViolation || breaksInstructions) {
        plan = retryPlan
        setNewDays(retryDays)
        breaksInstructions = retryCheck.hasClearViolation
        // An empty first answer was not checked.
        if (retryCheck.asksForRest) {
          wishes.allowsRest = true
          weekTargets[0]!.allowsRest = true
        }
      }
    }
    const onPlanDays = newDays.filter((d) => !isOffPlan(d))
    // What broke the instructions can be a session that is left out here. A corrected week was
    // already checked without those.
    if (breaksInstructions && plan !== retryPlan && onPlanDays.length < newDays.length) {
      breaksInstructions = (await checkInstructions(onPlanDays)).hasClearViolation
    }
    setNewDays(onPlanDays)
    volumeViolations = validateGeneratedBlockWeeks([daysToBlockWeek(newDays)], weekTargets)

    if (volumeViolations.length > 0) {
      const hadSessions = hasSessions()
      logger.warn('Retry still over budget - clamped generated week deterministically', {
        adjustmentCount: clampDays(weekTargets)
      })
      const { maxTss, lockedTss = 0, extraTss = 0 } = weekTargets[0]!
      if (maxTss && hadSessions && !hasSessions()) {
        isEmptiedByLimit =
          isCoveredByLocked(weekTargets[0]!) ||
          maxTss - lockedTss - extraTss < SHORTEST_HARD_SESSION_TSS
        isEmptiedByMistake = !isEmptiedByLimit
      }
    }
  }

  const isOverLoaded = breaksBudget(weekTargets)
  for (const d of newDays) d.targetTSS = honestTss(d)

  // The total the model states can differ from its own days.
  if (
    newDays.length === 0 ||
    (plan as any).days.some((d: any) => typeof d.targetTSS === 'number')
  ) {
    ;(plan as any).totalTSS = (plan as any).days.reduce(
      (sum: number, d: any) => sum + (d.targetTSS || 0),
      0
    )
  }

  logger.log('Plan generated from AI', {
    daysPlanned: (plan as any).days?.length,
    days: (plan as any).days?.map((d: any) => ({ date: d.date, type: d.workoutType })),
    totalTSS: (plan as any).totalTSS
  })

  // Save or update the plan
  const planData = {
    userId,
    weekStartDate: calendarStart,
    weekEndDate: calendarEnd,
    daysPlanned: effectiveDaysToPlan,
    status: 'ACTIVE',
    generatedBy: 'AI',
    modelVersion: aiSettings.aiModelPreference,
    planJson: plan as any,
    totalTSS: (plan as any).totalTSS,
    totalDuration: Array.isArray((plan as any)?.days)
      ? (plan as any).days.reduce((sum: number, d: any) => sum + (d.durationMinutes || 0) * 60, 0)
      : 0,
    workoutCount: Array.isArray((plan as any)?.days)
      ? (plan as any).days.filter((d: any) => d.workoutType !== 'Rest').length
      : 0
  }

  // Insert new workouts from the generated plan
  const dayOfWorkout = new Map<string, any>()
  /** What a later change of the week's targets can still shorten. */
  const sessionFields = (d: any) => ({
    title: d.title,
    description: [d.description, d.reasoningText && `Reasoning: ${d.reasoningText}`]
      .filter(Boolean)
      .join('\n\n'),
    durationSec: (d.durationMinutes || 0) * 60,
    distanceMeters: d.distanceMeters,
    tss: d.targetTSS
  })
  const workoutsToCreate: any[] = newDays.map((d: any) => {
    // The stored calendar day at UTC midnight, so that no timezone can shift it.
    const workoutDate = new Date(d.date)
    const externalId = `ai_gen_${userId}_${d.date}_${Date.now()}_${Math.random().toString(36).substring(7)}`
    dayOfWorkout.set(externalId, d)
    // "Rest" is preserved, "Gym" becomes "WeightTraining"; everything else passes through.
    const type = normalizeGeneratedWorkoutType(d.workoutType)
    const fields = sessionFields(d)

    return {
      id: randomUUID(),
      userId,
      date: workoutDate,
      ...fields,
      type,
      targetArea: d.targetArea,
      workIntensity: INTENSITY_SCORES[d.intensity] ?? null,
      category: 'WORKOUT',
      externalId,
      syncStatus: 'LOCAL_ONLY', // Mark as local initially
      trainingWeekId: undefined, // We'll link this if we have a TrainingWeek record
      managedBy: 'COACH_WATTS'
    }
  })

  /** What stays on the calendar keeps its time; the new workouts go around it. */
  const setStartTimes = async (
    tx: Prisma.TransactionClient,
    workouts: any[],
    schedule: typeof availability,
    booked: ExistingWorkout[]
  ) => {
    // A session next to the week can run past midnight.
    const { gte: dayBefore, lte: dayAfter } = withNeighbourDays(calendarStart, calendarEnd)
    const neighbours = await tx.plannedWorkout.findMany({
      where: { userId, date: { in: [dayBefore, dayAfter] } },
      select: BOOKED_WORKOUT_FIELDS
    })
    const pickStartTime = createStartTimePicker({
      availability: schedule,
      defaultStartTime: user.defaultWorkoutStartTime,
      booked: [...neighbours, ...booked],
      timezone
    })
    for (const workout of workouts) {
      workout.startTime = pickStartTime(
        workout.date,
        workout.type,
        workout.durationSec,
        null,
        // Without words of the athlete, a time of day is only the model's own idea.
        athleteInstructions || planInstructions || aiSettings.aiContext
          ? dayOfWorkout.get(workout.externalId).timeOfDay
          : null
      )
    }
  }

  logger.log('Workouts prepared for creation', {
    count: workoutsToCreate.length,
    dates: workoutsToCreate.map((w: { date: Date }) => w.date)
  })

  // A week that was asked for is the only one these workouts may go to. Otherwise the weeks of the
  // active plan on their days take them, if there are any.
  const targetWeeks = plannedWeek ? [plannedWeek] : await findActiveWeeks()
  if (payload.requestedAt) (plan as any).requestedAt = payload.requestedAt
  // Ending the plan ends its generated weeks too. The weeks of a block get new ids when it is
  // generated again, so the plan is what stays the same.
  ;(plan as any).trainingPlanId = targetWeeks[0]?.block?.trainingPlanId ?? null

  // A second answer that is as light can be what the athlete's words ask for.
  const canBeLight =
    instructionCheck.wantsLess || Boolean(planInstructions) || Boolean(aiSettings.aiContext?.trim())
  const isUnusable =
    (workoutsToCreate.length === 0 && !isFilledByOwn) ||
    isEmpty(newDays) ||
    (isIncomplete(newDays) && !canBeLight) ||
    isOverLoaded ||
    isEmptiedByMistake ||
    breaksInstructions
  if (!isFilledByLocked() && !isWeekOff && isUnusable) {
    logger.warn('No usable week in the answers - keeping existing workouts', {
      breaksInstructions
    })
    return UNUSABLE_RESULT
  }

  if (targetWeeks.length > 0) {
    logger.log('Linking generated workouts to TrainingWeek', {
      trainingWeekIds: targetWeeks.map((week) => week.id)
    })
    for (const workout of workoutsToCreate) {
      const date = formatDateUTC(workout.date)
      workout.trainingWeekId = targetWeeks.find((week) => isWithin(date, [week]))?.id
    }
  }

  const scope = buildWorkoutCleanupQuery({
    userId,
    startDate: new Date(firstPlannedDay),
    endDate: calendarEnd,
    anchorWorkoutIds: [
      ...new Set([...(anchorWorkoutIds || []), ...anchoredWorkouts.map((w) => w.id)])
    ]
  })

  // Replace the old schedule, the new one and its plan record together, or not at all.
  const saved = await prisma.$transaction(
    async (tx) => {
      // Runs for the same athlete take turns here, so that a later one replaces the earlier
      // schedule instead of adding to it. NO KEY leaves inserts that reference the user free.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`

      if (payload.requestedAt) {
        // An athlete has one draft preview, whichever week it shows.
        const savedPlans = await tx.weeklyTrainingPlan.findMany({
          where: isPreview
            ? { userId, ...DRAFT_PREVIEW }
            : {
                userId,
                ...NOT_A_DRAFT_PREVIEW,
                weekStartDate: { lte: calendarEnd },
                weekEndDate: { gte: calendarStart }
              },
          select: { id: true, planJson: true, totalTSS: true, workoutCount: true }
        })
        const requestedAt = ({ planJson }: { planJson: unknown }) =>
          (planJson as { requestedAt?: string } | null)?.requestedAt ?? ''
        if (savedPlans.some((plan) => requestedAt(plan) > payload.requestedAt!))
          return SUPERSEDED_RESULT
        // Another attempt already committed these sessions. Keep their ids and any later edits.
        const previous = savedPlans.find((plan) => requestedAt(plan) === payload.requestedAt)
        if (previous) return { previous }
      }

      // The day can have changed while the model answered. What is past by now stays.
      const currentDay = formatDateUTC(getUserLocalDate(timezone))
      if (!isPreview && currentDay > firstPlannedDay) firstPlannedDay = currentDay
      if (firstPlannedDay > formatDateUTC(calendarEnd)) {
        return { ...NO_DAYS_LEFT_RESULT, skipped: true }
      }

      // The athlete can set a week to 0 hours while the model answers.
      const currentRestWeeks = await findRestWeeks(tx)
      // Or move a race into it
      const currentRaceDays = await loadEventDays(tx, userId, calendarStart, calendarEnd)
      // Or enter an illness
      const currentNotes = await loadInterruptions(tx, userId, calendarStart, calendarEnd)
      // Or change when they can train
      const currentAvailability = await availabilityRepository.getFullSchedule(userId, tx)
      const isDayOff = (date: string, type: string) =>
        date < firstPlannedDay ||
        (type !== 'Rest' && isUnavailable(date, currentAvailability)) ||
        isWithin(date, currentRestWeeks) ||
        ((currentRaceDays.has(date) || isIllOrInjured(date, currentNotes)) &&
          !anchoredDays.has(date))
      let allowedWorkouts = workoutsToCreate.filter(
        (w: { date: Date; type: string }) => !isDayOff(formatDateUTC(w.date), w.type)
      )
      const updatePlanDays = (days: any[]) => {
        const sum = (field: string) =>
          days.reduce((total: number, d: any) => total + (d[field] || 0), 0)
        Object.assign(planData, {
          planJson: { ...(plan as any), days, totalTSS: sum('targetTSS') },
          totalTSS: sum('targetTSS'),
          totalDuration: sum('durationMinutes') * 60,
          workoutCount: days.filter((d: any) => d.workoutType !== 'Rest').length
        })
      }
      if (allowedWorkouts.length < workoutsToCreate.length) {
        updatePlanDays(
          (plan as any).days.filter(
            (d: any) => lockedDays.includes(d) || !isDayOff(d.date, d.workoutType)
          )
        )
      }

      /** Fits the sessions into the targets again, next to what is locked by now. */
      const fitWorkouts = (workouts: any[], targets: WeekVolumeTarget[]) => {
        setNewDays(workouts.map((w) => dayOfWorkout.get(w.externalId)))
        if (clampDays(targets) === 0) return workouts
        const fitting = workouts.filter((w) => newDays.includes(dayOfWorkout.get(w.externalId)))
        for (const workout of fitting) {
          Object.assign(workout, sessionFields(dayOfWorkout.get(workout.externalId)))
        }
        return fitting
      }
      let currentTargets = weekTargets

      // The lock makes a plan that is being ended right now wait for this save, or the reverse.
      const currentWeeks: Array<{
        startDate: Date
        endDate: Date
        volumeTargetMinutes: number
        tssTarget: number
        updatedAt: Date
      }> = []
      for (const targetWeek of targetWeeks) {
        const [plan] = await tx.$queryRaw<Array<{ status: string; isTemplate?: boolean }>>`
        SELECT plan."status", plan."isTemplate" FROM "TrainingPlan" plan
        JOIN "TrainingBlock" block ON block."trainingPlanId" = plan."id"
        JOIN "TrainingWeek" week ON week."blockId" = block."id"
        WHERE week."id" = ${targetWeek.id} FOR SHARE OF plan`
        if (!plan || hasPlanEnded(plan.status)) return PLAN_ENDED_RESULT
        if (isPreviewOnlyPlan(plan) !== isPreview) return PLAN_CHANGED_RESULT
        // A timeline edit, which waits for the same lock, moves weeks to other dates. The dates of
        // this run would then belong to another week, whose workouts must stay.
        const currentWeek = await tx.trainingWeek.findUnique({
          where: { id: targetWeek.id },
          select: {
            startDate: true,
            endDate: true,
            volumeTargetMinutes: true,
            tssTarget: true,
            updatedAt: true
          }
        })
        if (!currentWeek) return PLAN_ENDED_RESULT
        const isSameWeek = (['startDate', 'endDate'] as const).every(
          (field) => formatDateUTC(currentWeek[field]) === formatDateUTC(targetWeek[field])
        )
        if (!isSameWeek) return PLAN_CHANGED_RESULT
        currentWeeks.push(currentWeek)
        // The athlete can also lower the targets while the model answers.
        const current =
          planTargets && currentWeeks.length === targetWeeks.length
            ? planTargetsForPeriod(currentWeeks, calendarStart, calendarEnd)
            : null
        const isRetargeted =
          current &&
          !setsLoad &&
          (current.volumeTargetMinutes !== planTargets!.volumeTargetMinutes ||
            current.tssTarget !== planTargets!.tssTarget)
        if (isRetargeted) {
          const now = wantsBigWeek ? current : targetsNow(current)
          currentTargets = toWeekTargets(now.volumeTargetMinutes, now.ownTssTarget)
          allowedWorkouts = fitWorkouts(allowedWorkouts, currentTargets)
          if (breaksBudget(currentTargets)) return { ...UNUSABLE_RESULT, unusable: true }
          updatePlanDays(
            (planData.planJson as any).days.filter(
              (d: any) => lockedDays.includes(d) || newDays.includes(d)
            )
          )
        }
        if (isPreview) {
          await setStartTimes(
            tx,
            allowedWorkouts,
            currentAvailability,
            existingPlannedWorkouts.filter((w) => isAnchored(w) || w.managedBy === 'USER')
          )
          return {
            preview: await saveDraftWeekPreview(tx, planData, targetWeek.id, allowedWorkouts)
          }
        }
      }

      // The athlete can complete or skip a session while the model answers. From here on such an
      // edit waits for this save. The rule is the one for the days that were settled before.
      await tx.$queryRaw`
        SELECT "id" FROM "PlannedWorkout"
        WHERE "id" = ANY(${existingPlannedWorkouts.map((w) => w.id)}) ORDER BY "id" FOR UPDATE`
      const weekWorkouts = await tx.plannedWorkout.findMany({
        where: { userId, date: { gte: calendarStart, lte: calendarEnd } },
        orderBy: { date: 'asc' },
        select: WEEK_WORKOUT_FIELDS
      })
      const current = weekWorkouts.filter((w) => formatDateUTC(w.date) >= firstPlannedDay)
      const settledDays = daysOf(current.filter(isSettledSession))
      const isOnSettledDay = (w: { date: Date }) => settledDays.has(formatDateUTC(w.date))
      // Read again: the plan may have been deleted, or created by another run, in the meantime.
      const existingPlan = await tx.weeklyTrainingPlan.findFirst({
        where: planOfThisWeek,
        orderBy: { weekStartDate: 'desc' },
        select: { id: true, planJson: true }
      })
      // This run only replaces what it has seen, and what another run made for the same day. The
      // external ID names that day until the session is published and gets the one of its event.
      const { generatedWorkouts } = (existingPlan?.planJson ?? {}) as {
        generatedWorkouts?: Record<string, string>
      }
      const isGeneratedFor = (w: ExistingWorkout, day: string) =>
        generatedWorkouts?.[w.id] === day || w.externalId?.startsWith(`ai_gen_${userId}_${day}_`)
      const isChangedMeanwhile = (w: ExistingWorkout) => {
        if (w.managedBy === 'USER') return false
        const seen = existingPlannedWorkouts.find(({ id }) => id === w.id)
        // Moved, or taken out of the plan: then the athlete keeps it.
        return seen
          ? seen.date.getTime() !== w.date.getTime() || seen.trainingWeekId !== w.trainingWeekId
          : !isGeneratedFor(w, formatDateUTC(w.date))
      }
      // A recommendation can have been accepted while the model answered.
      const acceptedIds = await findAcceptedIds(tx)
      const raceIds = await findRaceIds(
        tx,
        userId,
        current.flatMap((w) => w.externalId ?? [])
      )
      scope.id.notIn.push(
        ...current
          .filter(
            (w) =>
              isOnSettledDay(w) ||
              isSettled(w) ||
              acceptedIds.includes(w.id) ||
              isChangedMeanwhile(w) ||
              isOwnSession(w, raceIds) ||
              isBeingAdjusted(w)
          )
          .map((w) => w.id)
      )
      const isKept = (w: { id: string }) => scope.id.notIn.includes(w.id)
      // A race is no session of the plan: it stays, and takes nothing of the week's volume.
      const races = current.filter((w) => isAthleteRace(w, raceIds))
      // A kept workout can have moved to another day of the week meanwhile.
      const keptDays = daysOf([
        ...current.filter((w) => isKept(w) && !isPlannedNote(w) && !isDayShared(w)),
        ...races
      ])
      let newWorkouts = allowedWorkouts.filter(
        (w: { date: Date }) => !isOnSettledDay(w) && !keptDays.has(formatDateUTC(w.date))
      )
      const currentLocked = weekWorkouts.filter(
        (w) =>
          !isPlannedNote(w) &&
          (formatDateUTC(w.date) < firstPlannedDay ||
            (isKept(w) && (!races.includes(w) || anchoredWorkouts.some(({ id }) => id === w.id))))
      )
      const currentLockedDays = toLockedDays(currentLocked)
      const isLockedChanged = JSON.stringify(currentLockedDays) !== JSON.stringify(lockedDays)
      const currentExtra = await loadExtraTraining(tx, currentLocked)
      const isLoadChanged =
        isLockedChanged ||
        currentExtra.minutes !== extraTraining.minutes ||
        currentExtra.tss !== extraTraining.tss
      if (isLoadChanged) {
        const locked = loadOfLocked(currentLocked)
        const targets = currentTargets.map((target) => withTakenLoad(target, locked, currentExtra))
        newWorkouts = fitWorkouts(newWorkouts, targets)
        if (breaksBudget(targets)) return { ...UNUSABLE_RESULT, unusable: true }
      }
      if (newWorkouts.length < allowedWorkouts.length || isLoadChanged) {
        updatePlanDays(
          [...currentLockedDays, ...newWorkouts.map((w) => dayOfWorkout.get(w.externalId))].sort(
            (a, b) => a.date.localeCompare(b.date)
          )
        )
      }
      // The answer had sessions, but none for the days that are still open: the week keeps what it has.
      const savedTargets = currentTargets.map((target) =>
        withTakenLoad(target, loadOfLocked(currentLocked), currentExtra)
      )[0]!
      const isStillOpen = (date: string) =>
        !isDayOff(date, '') &&
        !settledDays.has(date) &&
        !keptDays.has(date) &&
        !current.some((w) => formatDateUTC(w.date) === date && isDayShared(w))
      const isSession = (w: { type: string }) => w.type !== 'Rest'
      if (
        workoutsToCreate.some(isSession) &&
        !newWorkouts.some(isSession) &&
        !isCoveredByLocked(savedTargets) &&
        !leavesNoRoomForLoad(savedTargets) &&
        freeDays.some(isStillOpen)
      ) {
        return { ...UNUSABLE_RESULT, unusable: true }
      }
      // What is added from here on stays as well.
      const replaceable = {
        ...scope,
        AND: [{ id: { in: current.filter((w) => !races.includes(w)).map((w) => w.id) } }]
      }
      await setStartTimes(
        tx,
        newWorkouts,
        currentAvailability,
        weekWorkouts.filter(
          (w) =>
            isKept(w) ||
            races.includes(w) ||
            w.managedBy === 'USER' ||
            formatDateUTC(w.date) < firstPlannedDay
        )
      )

      planData.planJson = {
        ...(planData.planJson as any),
        generatedWorkouts: Object.fromEntries(newWorkouts.map((w) => [w.id, formatDateUTC(w.date)]))
      }
      const savedPlan = existingPlan
        ? await tx.weeklyTrainingPlan.update({
            where: { id: existingPlan.id },
            data: { ...planData, updatedAt: new Date() }
          })
        : await tx.weeklyTrainingPlan.create({ data: planData })

      // Unlink User-Managed Workouts (preserve them)
      await tx.plannedWorkout.updateMany({
        where: { ...replaceable, managedBy: 'USER' },
        data: { trainingWeekId: null }
      })
      // Remember our own workouts, to remove their published copies.
      const candidates = await tx.plannedWorkout.findMany({
        where: { ...replaceable, managedBy: 'COACH_WATTS' },
        select: {
          id: true,
          externalId: true,
          publishTargets: PUBLISHED_EVENT_TARGETS
        }
      })
      const deleted = await tx.plannedWorkout.deleteMany({
        where: { ...replaceable, managedBy: { not: 'USER' } }
      })
      // A workout the athlete took over in the meantime survives the delete.
      const survivors = candidates.length
        ? await tx.plannedWorkout.findMany({
            where: { id: { in: candidates.map((w) => w.id) } },
            select: { id: true }
          })
        : []
      // A publish can record the event only on its target, which the delete cascades away.
      const removals = candidates
        .filter((w) => !survivors.some((s) => s.id === w.id))
        .flatMap((w) => {
          const externalId = getPublishedEventId({ ...w, managedBy: 'COACH_WATTS' })
          if (!externalId) return []
          return {
            userId,
            entityType: 'planned_workout',
            entityId: w.id,
            operation: 'DELETE',
            payload: { externalId },
            status: 'PENDING',
            attempts: 0
          }
        })
      // Saved with the delete, after which nothing else knows these events.
      if (removals.length > 0) await tx.syncQueue.createMany({ data: removals })
      // Use createMany but we need to match the type exactly.
      const created = await tx.plannedWorkout.createMany({ data: newWorkouts as any })
      return { savedPlan, queuedRemovals: removals.length, deleted, created }
    },
    // Creating or ending a plan can hold the lock for a while.
    { maxWait: 10_000, timeout: 60_000 }
  )
  if ('unusable' in saved) {
    logger.warn('The sessions do not fit the changed week - keeping existing workouts')
    return UNUSABLE_RESULT
  }
  if ('skipped' in saved) {
    logger.warn('The plan or the day changed during generation, skipping persistence', {
      trainingWeekIds: targetWeeks.map((week) => week.id),
      reason: saved.reason
    })
    return saved
  }
  const buildResult = (weeklyPlan: {
    id: string
    totalTSS: number | null
    workoutCount: number | null
  }) => ({
    success: true,
    planId: weeklyPlan.id,
    userId,
    weekStart: alignedWeekStart.toISOString(),
    weekEnd: alignedWeekEndUTC.toISOString(),
    daysPlanned: effectiveDaysToPlan,
    totalTSS: weeklyPlan.totalTSS,
    workoutCount: weeklyPlan.workoutCount
  })
  if (saved.previous && isPreview) return buildResult(saved.previous)
  if (saved.preview) {
    logger.log('Draft week preview saved', { planId: saved.preview.id })
    return buildResult(saved.preview)
  }
  if (saved.previous) {
    logger.log('An earlier attempt has saved the week, finishing it', { planId: saved.previous.id })
  } else {
    logger.log('Replaced planned workouts', {
      deleted: saved.deleted.count,
      created: saved.created.count,
      preservedAnchors: anchorWorkoutIds?.length || 0
    })
    await processQueuedRemovals(saved.queuedRemovals)
  }

  // Every day of the planned range can have lost or gained a session.
  await refreshStoredFuelingPlans(
    userId,
    Array.from(
      { length: effectiveDaysToPlan },
      (_, day) => new Date(calendarStart.getTime() + day * 86400000)
    ).filter((date) => formatDateUTC(date) >= firstPlannedDay),
    'GenerateWeeklyPlan'
  )

  const createdExternalIds = workoutsToCreate.map((w: any) => w?.externalId).filter(Boolean)
  if (saved.previous || createdExternalIds.length > 0) {
    const createdWorkouts = await prisma.plannedWorkout.findMany({
      where: {
        userId,
        ...(saved.previous
          ? {
              // Publishing a workout replaces this id and the status.
              externalId: { startsWith: `ai_gen_${userId}_` },
              syncStatus: 'LOCAL_ONLY',
              createdAt: { gte: new Date(payload.requestedAt!) },
              date: { gte: calendarStart, lte: calendarEnd }
            }
          : { externalId: { in: createdExternalIds } })
      },
      select: {
        id: true,
        userId: true,
        externalId: true,
        date: true,
        startTime: true,
        title: true,
        description: true,
        type: true,
        durationSec: true,
        tss: true,
        managedBy: true
      }
    })

    for (const workout of createdWorkouts) {
      await autoUploadPlannedWorkoutToIntervalsIfEnabled(workout)
    }
  }

  const savedPlan = saved.previous ?? saved.savedPlan
  logger.log('Plan saved', { planId: savedPlan.id })

  return buildResult(savedPlan)
}

registerTaskHandler('generate-weekly-plan', runGenerateWeeklyPlan)

export const generateWeeklyPlanTask = task({
  id: 'generate-weekly-plan',
  // Up to two AI calls of 240s and three checks of 60s, then one Intervals.icu upload per workout.
  maxDuration: 900,
  queue: userBackgroundQueue,
  run: async (
    payload: {
      userId: string
      startDate: Date
      daysToPlan: number
      userInstructions?: string
      trainingWeekId?: string
      anchorWorkoutIds?: string[]
      keepsAccepted?: boolean
      planId?: string
      weekDays?: { start: string; end: string }
      preview?: boolean
      planFromDate?: string
      requestedAt?: string
    },
    context?: TaskAttemptContext
  ) => {
    // A run that an earlier version queued does not say when it was asked for.
    return runGenerateWeeklyPlan({
      ...payload,
      requestedAt: payload.requestedAt ?? getRunCreatedAt(context)
    })
  }
})
