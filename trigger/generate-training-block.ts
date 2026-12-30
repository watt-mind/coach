import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { Prisma, type SyncQueue } from '@prisma/client'
import { v5 as uuidv5 } from 'uuid'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import { describeRace, loadEventDays, multiDayEventGuidance } from '../server/utils/event-schedule'
import { describeGoalTarget } from '../server/utils/goal-target'
import {
  formatPromptDistanceUnitRule,
  formatPromptHeight,
  formatPromptWeight
} from '../server/utils/ai-prompt-format'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'
import { prisma } from '../server/utils/db'
import {
  BOOKED_WORKOUT_FIELDS,
  createStartTimePicker,
  hasStartTimes,
  isMarkedUnavailable,
  withNeighbourDays
} from '../server/utils/start-time-slots'
import {
  asksForRestWeek,
  describeInterruptions,
  isIllOrInjured,
  loadInterruptions,
  isInterrupted,
  mentionsRest,
  namesDay
} from '../server/utils/plans/interruptions'
import { namedPlanSports } from '../server/utils/plans/named-sports'
import { calendarDaysBetween } from '../shared/event-dates'
import { isPlannedNote } from '../shared/planned-note'
import { B_RACE_TAPER_DAYS } from '../shared/race-plan'
import { isRestWeek } from '../shared/rest-week'
import { NO_TRAINING_HISTORY } from './utils/training-history'
import { userReportsQueue } from './queues'
import {
  getUserTimezone,
  getStartOfDaysAgoUTC,
  getStartOfDayUTC,
  formatUserDate,
  getUserLocalDate,
  formatDateUTC,
  formatStoredDay,
  calculateAge
} from '../server/utils/date'
import {
  easeForRecovery,
  formatHealthEvents,
  formatLeast,
  limitsForRecovery,
  loadRecoveryState
} from '../server/utils/plans/recovery-need'
import { HEALTH_SAFETY_RULES } from '../server/utils/coach-safety'
import { getCurrentFitnessSummary } from '../server/utils/training-stress'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { TRAINING_BLOCK_TYPES, TRAINING_BLOCK_FOCUSES } from '../app/utils/training-constants'
import { availabilityRepository } from '../server/utils/repositories/availabilityRepository'
import {
  dispatchSavedGeneration,
  enqueuePlannedWorkoutStructureGeneration
} from '../server/utils/planned-workout-structure-trigger'
import { refreshStoredFuelingPlans } from '../server/utils/nutrition/refresh-stored-fueling'
import {
  autoUploadPlannedWorkoutToIntervalsIfEnabled,
  processSyncQueueItem
} from '../server/utils/intervals-sync'
import { getPublishedEventId, PUBLISHED_EVENT_TARGETS } from '../server/utils/published-event'
import { lockUser } from '../server/utils/user-lock'
import { registerTaskHandler } from '../server/utils/task-registry'
import { hasRetriedRunUsage } from '../server/utils/quotas/run-usage'
import type { TaskAttemptContext } from '../server/utils/task-retry'
import { findRaceIds, isAthleteRace, isOwnSession } from '../server/utils/planned-sessions'
import { takeActivationUnit } from '../server/utils/plans/activation-allowance'
import { describeRecoveryRhythm, ownTssTarget } from '../server/utils/plans/week-targets'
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
import { WORKOUT_LOAD_SELECT, type WorkoutLoad } from '../shared/training-load'
import { isPreviewOnlyPlan } from '../server/utils/plans/draft-preview'
import { goalRaceDate } from '../server/utils/goal-context'
import { hasPlanEnded } from '../server/utils/plans/ended-plan'
import { describePlanRaceGap } from '../server/utils/plans/plan-span'
import { clearEndedPlans } from '../server/utils/plans/replaced-plans'
import { endGeneratedWeeks, processQueuedRemovals } from '../server/utils/planned-workout-service'
import { isBeingAdjusted, RUNNING_ADJUSTMENTS } from '../server/utils/structure-generation-run'
import { normalizeGeneratedWorkoutType } from '../server/utils/plans/workout-type'
import { DEFAULT_PLAN_SPORTS, planSportsOf, textSessionRule } from '../shared/plan-sports'
import {
  validateGeneratedBlockWeeks,
  resolveGeneratedWeeks,
  formatMissingWeeksFeedback,
  clampGeneratedBlockWeeks,
  formatViolationsFeedback,
  lacksSessions,
  leavesNoRoomForLoad,
  staysOverLoaded,
  weekScheduledTss,
  type GeneratedBlockWeek,
  type WeekVolumeTarget
} from '../server/utils/plans/block-volume'

const trainingBlockSchema = {
  type: 'object',
  properties: {
    weeks: {
      type: 'array',
      description: 'List of training weeks in this block',
      items: {
        type: 'object',
        properties: {
          weekNumber: { type: 'integer', description: '1-based index within the block' },
          focus_key: {
            type: 'string',
            description: 'Standardized key (e.g. AEROBIC_ENDURANCE, RECOVERY, VO2_MAX)'
          },
          focus_label: {
            type: 'string',
            description: 'User-facing label (e.g. "Aerobic Endurance & Skills")'
          },
          explanation: {
            type: 'string',
            description: 'Reasoning for this week structure and focus'
          },
          volumeTargetMinutes: { type: 'integer' },
          workouts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                dayOfWeek: { type: 'integer', description: '0=Sunday, 1=Monday, ..., 6=Saturday' },
                title: { type: 'string', description: "Workout title (e.g. '3x10m Sweet Spot')" },
                description: {
                  type: 'string',
                  description: 'Brief description of the workout goal'
                },
                type: {
                  type: 'string',
                  description:
                    'Type of workout. DO NOT use generic terms like "Active Recovery" - map recovery sessions to a light "Ride"/"Run" or "Rest". "Gym" means strength training.',
                  enum: [...DEFAULT_PLAN_SPORTS, 'Rest']
                },
                durationMinutes: { type: 'integer' },
                tssEstimate: { type: 'integer' },
                intensity: {
                  type: 'string',
                  enum: ['recovery', 'easy', 'moderate', 'hard', 'very_hard'],
                  description: 'Overall intensity level'
                }
              },
              required: ['dayOfWeek', 'title', 'type', 'durationMinutes', 'intensity']
            }
          }
        },
        required: ['weekNumber', 'workouts']
      }
    }
  },
  required: ['weeks']
}

/** The longest plan, of which a block is a part. */
const MAX_BLOCK_WEEKS = 104

/** The schema of an answer that can only hold the given sports. */
function blockSchemaFor(sports: string[]) {
  const schema = structuredClone(trainingBlockSchema)
  schema.properties.weeks.items.properties.workouts.items.properties.type.enum = [...sports, 'Rest']
  return schema
}

export async function runGenerateTrainingBlock(
  payload: {
    userId: string
    blockId: string
    anchorWorkoutIds?: string[]
    /** Own sessions that the athlete chose not to plan around. They stay, but hold no day. */
    leftOutWorkoutIds?: string[]
    triggerStructureForWeekNumber?: number
    countsTowardQuota?: boolean
    /** Set when all blocks of an activation share one unit: since when it can have been taken. */
    sharesUnitSince?: string
    /** When the run was asked for, so that a retried attempt finds the unit already taken. */
    requestedAt?: string
  },
  context?: TaskAttemptContext
) {
  const { userId, blockId, anchorWorkoutIds, triggerStructureForWeekNumber } = payload

  logger.log('Starting training block generation', {
    userId,
    blockId,
    anchorWorkoutIds,
    triggerStructureForWeekNumber
  })

  const timezone = await getUserTimezone(userId)
  const aiSettings = await getUserAiSettings(userId)
  const now = new Date()
  const localDate = formatUserDate(now, timezone)
  const userLocalToday = getUserLocalDate(timezone)

  // 1. Fetch Context
  const readAt = new Date()
  const block = await prisma.trainingBlock.findUnique({
    where: { id: blockId },
    include: {
      plan: {
        include: {
          goal: {
            include: { events: { where: { userId } } }
          },
          blocks: {
            orderBy: { order: 'asc' },
            select: {
              id: true,
              order: true,
              name: true,
              type: true,
              startDate: true,
              durationWeeks: true,
              primaryFocus: true
            }
          }
        }
      },
      weeks: {
        select: {
          id: true,
          weekNumber: true,
          volumeTargetMinutes: true,
          tssTarget: true,
          updatedAt: true,
          isRecovery: true,
          focus: true,
          focusKey: true,
          focusLabel: true,
          workouts: {
            select: { id: true, date: true, structureGenerationRuns: RUNNING_ADJUSTMENTS }
          }
        },
        orderBy: { weekNumber: 'asc' }
      }
    }
  })

  if (!block) {
    logger.warn('[GenerateBlock] The block no longer exists, skipping generation', { blockId })
    return { success: true, blockId, skipped: true }
  }
  if (hasPlanEnded(block.plan.status)) {
    logger.log('[GenerateBlock] The plan has ended, skipping generation', { blockId })
    return { success: true, blockId, skipped: true }
  }
  if (isPreviewOnlyPlan(block.plan)) {
    logger.log('[GenerateBlock] The plan is not active, skipping generation', { blockId })
    return { success: true, blockId, skipped: true }
  }
  // Plans from the library have no goal.
  const goal = block.plan.goal

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      ftp: true,
      defaultWorkoutStartTime: true,
      weight: true,
      weightUnits: true,
      weightSourceMode: true,
      height: true,
      heightUnits: true,
      maxHr: true,
      aiPersona: true,
      dob: true,
      sex: true,
      language: true,
      distanceUnits: true
    }
  })
  const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
    weight: user?.weight,
    weightSourceMode: user?.weightSourceMode,
    weightUnits: user?.weightUnits
  })
  const availability = await availabilityRepository.getFullSchedule(userId)
  const availabilitySummary = availabilityRepository.formatForPrompt(availability)

  const userAge = calculateAge(user?.dob, timezone)
  logger.log('[GenerateBlock] Block fetched', {
    blockId,
    durationWeeks: block.durationWeeks,
    startDate: block.startDate
  })

  // Fetch Anchored Workouts
  const anchoredWorkouts = anchorWorkoutIds?.length
    ? await prisma.plannedWorkout.findMany({
        where: {
          id: { in: anchorWorkoutIds },
          userId,
          // The athlete can skip one after choosing it; its day is then free for another session.
          completionStatus: { not: 'SKIPPED' }
        },
        select: {
          id: true,
          date: true,
          title: true,
          type: true,
          category: true,
          durationSec: true,
          startTime: true,
          tss: true,
          completed: true,
          completionStatus: true,
          completedWorkouts: RECORDINGS
        }
      })
    : []

  // A note stays as well, but takes no training day.
  const anchoredIds = anchoredWorkouts.map((w) => w.id)
  const anchoredSessions = anchoredWorkouts.filter((w) => !isPlannedNote(w))

  // Fetch latest athlete profile
  const athleteProfileReport = await prisma.report.findFirst({
    where: {
      userId,
      type: 'ATHLETE_PROFILE',
      status: 'COMPLETED'
    },
    orderBy: { createdAt: 'desc' },
    select: { analysisJson: true, createdAt: true }
  })

  let athleteProfileContext = ''
  if (athleteProfileReport?.analysisJson) {
    const profile = athleteProfileReport.analysisJson as any
    athleteProfileContext = `
DETAILED ATHLETE ANALYSIS (Generated ${formatUserDate(athleteProfileReport.createdAt, timezone)}):
Training Characteristics:
${profile.training_characteristics?.training_style || 'No data'}
Strengths: ${profile.training_characteristics?.strengths?.join(', ') || 'None listed'}
Areas for Development: ${profile.training_characteristics?.areas_for_development?.join(', ') || 'None listed'}

Recovery Profile: ${profile.recovery_profile?.recovery_pattern || 'Unknown'}
${profile.recovery_profile?.key_observations ? profile.recovery_profile.key_observations.map((o: string) => `- ${o}`).join('\n') : ''}

Recent Performance Trend: ${profile.recent_performance?.trend || 'Unknown'}

Planning Context:
${profile.planning_context?.current_focus ? `Current Focus: ${profile.planning_context.current_focus}` : ''}
${profile.planning_context?.limitations?.length ? `Limitations: ${profile.planning_context.limitations.join(', ')}` : ''}
${profile.planning_context?.opportunities?.length ? `Opportunities: ${profile.planning_context.opportunities.join(', ')}` : ''}
`
  }

  const currentFitness = await getCurrentFitnessSummary(userId, undefined, {
    adjustForTodayUncompletedPlannedTSS: true,
    timezone
  })

  // 2. Prepare Context Data
  // The stored weeks decide: after a change of rhythm they can differ from the block's cadence.
  const recoveryWeekNumbers = block.weeks.filter((w) => w.isRecovery).map((w) => w.weekNumber)
  const recoveryWeeks =
    block.weeks.length === 0
      ? `Week ${block.recoveryWeekIndex || block.plan.recoveryRhythm}`
      : recoveryWeekNumbers.length > 0
        ? recoveryWeekNumbers.map((n) => `Week ${n}`).join(', ')
        : 'None'

  // Calculate Global Week Context
  let globalWeekStart = 1
  for (const b of block.plan.blocks) {
    if (b.id === block.id) break
    globalWeekStart += b.durationWeeks
  }
  const globalWeekEnd = globalWeekStart + block.durationWeeks - 1
  const totalPlanWeeks = block.plan.blocks.reduce((sum, b) => sum + b.durationWeeks, 0)

  const planOverview = block.plan.blocks
    .map(
      (b) =>
        `${b.order}. ${b.name} (${b.type}): ${b.durationWeeks} weeks - Focus: ${b.primaryFocus}${b.id === block.id ? ' [CURRENT]' : ''}`
    )
    .join('\n')

  const weekSchedules: {
    weekNumber: number
    startDate: Date
    endDate: Date
    validDays: Date[]
  }[] = []
  // Force to UTC midnight to ensure calendar stability
  const rawCursor = new Date(block.startDate)
  let currentCursor = new Date(
    Date.UTC(rawCursor.getUTCFullYear(), rawCursor.getUTCMonth(), rawCursor.getUTCDate())
  )
  const firstBlockDay = new Date(currentCursor)
  let calendarContext = ''

  // Nothing new goes on the days of a race. A locked workout there stays in the plan.
  const anchoredDays = new Set(anchoredSessions.map((w) => formatDateUTC(w.date)))
  const blockEnd = new Date(currentCursor.getTime() + (block.durationWeeks * 7 - 1) * 86400000)
  const eventDays = await loadEventDays(prisma, userId, currentCursor, blockEnd)
  const isRaceFree = (day: Date) =>
    !eventDays.has(formatDateUTC(day)) || anchoredDays.has(formatDateUTC(day))
  // Nor on a day of illness or injury, or one without training time that the athlete did not name.
  const interruptions = await loadInterruptions(prisma, userId, currentCursor, blockEnd)
  const namingInstructions = (block.plan as any).customInstructions
  const isUnavailable = (day: Date, schedule = availability) =>
    isMarkedUnavailable(schedule.find((a: any) => a.dayOfWeek === day.getUTCDay())) &&
    !namesDay(namingInstructions, formatDateUTC(day))
  const isFree = (day: Date) =>
    isRaceFree(day) && !isIllOrInjured(formatDateUTC(day), interruptions) && !isUnavailable(day)

  for (let i = 0; i < block.durationWeeks; i++) {
    const weekStart = new Date(currentCursor)

    // Always use strict 7-day weeks to match initialization logic
    const weekEnd = new Date(weekStart)
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 6)

    // Generate valid days
    const validDays = []
    const loopDate = new Date(weekStart)

    const todayStr = formatDateUTC(userLocalToday)

    // Iterate through exactly 7 days
    for (let d = 0; d < 7; d++) {
      const dateStr = formatDateUTC(loopDate)
      if (dateStr >= todayStr) {
        validDays.push(new Date(loopDate))
      }
      loopDate.setUTCDate(loopDate.getUTCDate() + 1)
    }

    weekSchedules.push({
      weekNumber: i + 1,
      startDate: weekStart,
      endDate: weekEnd,
      validDays
    })

    // Format for Prompt
    const storedWeek = block.weeks.find((w) => w.weekNumber === i + 1)
    const plannableDays = storedWeek && isRestWeek(storedWeek) ? [] : validDays.filter(isFree)
    const daysText = plannableDays
      .map((d) => {
        const dayName = d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })
        const dStr = formatDateUTC(d)
        return `${dayName} (${dStr})`
      })
      .join(', ')

    let noDaysText = 'The week is off.'
    if (validDays.length === 0) noDaysText = 'All days in this week are in the past.'
    else if (!validDays.some(isRaceFree)) noDaysText = 'The athlete races on every day left.'
    else if (!validDays.some(isFree)) noDaysText = 'The athlete cannot train on any day left.'
    const raceDays = validDays.filter((d) => !isRaceFree(d)).map((d) => formatDateUTC(d))
    const raceText = raceDays.length ? ` (race days, NO workouts: ${raceDays.join(', ')})` : ''
    calendarContext += `Week ${i + 1} (${formatDateUTC(weekStart)} to ${formatDateUTC(weekEnd)}): ${daysText || `${noDaysText} Provide focus/explanation but NO workouts.`}${raceText}\n`

    // Next week starts next day
    currentCursor = new Date(weekEnd)
    currentCursor.setUTCDate(currentCursor.getUTCDate() + 1)
  }

  const nextWeek = weekSchedules.find(({ endDate }) => endDate >= userLocalToday)
  const firstDay = new Date(
    Math.max(userLocalToday.getTime(), nextWeek?.startDate.getTime() ?? userLocalToday.getTime())
  )
  const [recentTraining, recoveryState] = await Promise.all([
    loadRecentTraining(userId),
    loadRecoveryState(userId, { timezone, firstDay, fitness: currentFitness })
  ])
  /** Recovery concerns the first days: the running week, and the next one when that is nearly over. */
  const recoveryNeedOf = (schedule: { startDate: Date; endDate: Date }) =>
    schedule.endDate >= userLocalToday &&
    schedule.startDate.getTime() - firstDay.getTime() <= 3 * 86400000
      ? recoveryState.need
      : null
  /** What the plan asks of a week, or less after a break and while the athlete recovers. */
  const targetsNow = (week: Parameters<typeof ownTssTarget>[0] & { weekNumber: number }) => {
    const schedule = weekSchedules.find((s) => s.weekNumber === week.weekNumber)
    const targets = {
      volumeTargetMinutes: week.volumeTargetMinutes as number | null,
      tssTarget: ownTssTarget(week)
    }
    if (!schedule) return targets
    const afterBreak = easeAfterBreak(targets, recentTraining, {
      weeksAhead: weeksAhead(userLocalToday, schedule.endDate)
    })
    return (
      easeForRecovery(afterBreak ?? targets, recentTraining, recoveryNeedOf(schedule)) ??
      afterBreak ??
      targets
    )
  }
  const isEased = (week: (typeof block.weeks)[number]) =>
    targetsNow(week).volumeTargetMinutes !== week.volumeTargetMinutes
  const recoveryWeek = (weekNumber: number) => {
    const schedule = weekSchedules.find((s) => s.weekNumber === weekNumber)
    return schedule && recoveryNeedOf(schedule)
  }
  // Map existing weeks to get volume targets before we delete them
  const volumeTargets = block.weeks
    .map((w) => {
      if (isRestWeek(w)) {
        return `Week ${w.weekNumber}: 0 mins - the athlete takes this week off. NO workouts.`
      }
      const { volumeTargetMinutes, tssTarget } = targetsNow(w)
      return `Week ${w.weekNumber}: ${volumeTargetMinutes ?? 0} mins (TSS ~${tssTarget ?? w.tssTarget})${w.isRecovery ? ' - recovery week' : ''}${isEased(w) ? (recoveryWeek(w.weekNumber) ? ' - lighter, RECOVERY FIRST' : ' - lighter after a break') : ''}`
    })
    .join('\n')
  const recoveryWeeksNow = block.weeks.filter((w) => !isRestWeek(w) && recoveryWeek(w.weekNumber))
  const recoveryNote = recoveryWeeksNow.length
    ? `\nRECOVERY FIRST in week ${recoveryWeeksNow.map((w) => w.weekNumber).join(' and ')}, because of ${recoveryState.need!.reason}. This goes before the phase and the progression of the block. Its budget is the most that is fine, not something to reach: ${formatLeast(recoveryState.need!)}, also where a rule below asks for the budget. While an illness, a warning sign such as chest pain, or a bone injury is not over or not yet checked by a doctor, plan rest days only, or what is free of pain with an injury. Otherwise start with rest or very easy sessions, add no hard session (threshold, VO2 or race pace) in the first four days left and at most one short one after them, and say in the explanation of the week why it is light. A hard or long session that the athlete keeps in this time stays on the calendar, but never call it an order. Where only rest days are right, say in that explanation to skip it, otherwise to shorten it, make it easy or skip it.`
    : ''
  const breakNote = block.weeks.some((w) => isEased(w) && !recoveryWeek(w.weekNumber))
    ? "\nBACK AFTER A BREAK: two of the athlete's last weeks together had less than half of their usual training, and they are building up again. The plan's targets of the weeks marked above are lowered for a safe return. Start them with easy sessions, keep hard ones few and short, and say in their explanation that they are lighter because of those light weeks."
    : ''

  logger.log('[GenerateBlock] Calendar schedules generated', { count: weekSchedules.length })
  // In a plan started in the past, the first weeks have no days left. A week off has no workouts.
  const structureWeekNumber =
    triggerStructureForWeekNumber &&
    weekSchedules.find(
      (s) =>
        s.weekNumber >= triggerStructureForWeekNumber &&
        s.validDays.some(isFree) &&
        !block.weeks.some((w) => w.weekNumber === s.weekNumber && isRestWeek(w))
    )?.weekNumber

  // The weeks that a run saves have ids of their own to it, so that a new attempt of the run finds
  // them. It must not save again: what the athlete has moved into them since would look replaceable.
  const { requestedAt } = payload
  const runWeekId = (weekNumber: number) =>
    requestedAt ? uuidv5(JSON.stringify([blockId, requestedAt, weekNumber]), uuidv5.URL) : undefined
  // Any number: an edit of the plan between two attempts can number the weeks anew.
  const runWeekIds = new Set(Array.from({ length: MAX_BLOCK_WEEKS }, (_, i) => runWeekId(i + 1)))
  const isOfThisRun = (week: { id: string }) => runWeekIds.has(week.id)
  const savedWeeks = requestedAt ? block.weeks.filter(isOfThisRun) : []
  if (requestedAt && savedWeeks.length > 0) {
    logger.log('[GenerateBlock] An earlier attempt has saved the block, finishing it', { blockId })
    const unpublished = await prisma.plannedWorkout.findMany({
      where: {
        userId,
        // Publishing a workout replaces this id and the status.
        OR: savedWeeks.map(({ id }) => ({ externalId: { startsWith: `ai-gen-${id}-` } })),
        syncStatus: 'LOCAL_ONLY'
      },
      select: { externalId: true }
    })
    const structureWeek = savedWeeks.find((week) => week.weekNumber === structureWeekNumber)
    const withoutStructure = structureWeek
      ? await prisma.plannedWorkout.findMany({
          where: {
            userId,
            trainingWeekId: structureWeek.id,
            managedBy: 'COACH_WATTS',
            // Not those that the run kept
            createdAt: { gte: new Date(requestedAt) },
            type: { notIn: ['Rest', 'Active Recovery'] },
            structuredWorkout: { equals: Prisma.AnyNull },
            structureGenerationRuns: { none: {} }
          },
          select: { id: true }
        })
      : []
    // A run can have been saved without its job, when the attempt stopped in between.
    const undispatched = await prisma.workoutStructureGenerationRun.findMany({
      where: {
        userId,
        source: 'block',
        status: 'PENDING',
        triggerRunId: null,
        plannedWorkout: { trainingWeekId: { in: savedWeeks.map((week) => week.id) } }
      },
      select: {
        id: true,
        plannedWorkoutId: true,
        generationRevision: true,
        idempotencyKey: true,
        source: true,
        requestSnapshot: true
      }
    })
    for (const run of undispatched) await dispatchSavedGeneration(userId, run)
    return finishSavedBlock({
      userId,
      blockId,
      changedDates: weekSchedules.flatMap((schedule) => schedule.validDays),
      // Removals of an earlier attempt are left to the periodic sync.
      intervalsDeleteItems: [],
      createdExternalIds: unpublished.map((w) => w.externalId),
      workoutIdsToStructure: withoutStructure.map((w) => w.id)
    })
  }

  // Own sessions stay whether or not they were chosen, so the block is planned around them too.
  const ownSessions = await findOwnSessions(prisma, {
    userId,
    from: userLocalToday > firstBlockDay ? userLocalToday : firstBlockDay,
    to: blockEnd,
    exceptIds: [...(anchorWorkoutIds ?? []), ...(payload.leftOutWorkoutIds ?? [])]
  })
  // A session that the athlete is having adjusted stays, also when the adjustment ends meanwhile.
  const adjustedSessions = await findAdjustedSessions(prisma, {
    userId,
    ids: block.weeks
      .flatMap((week) => week.workouts ?? [])
      .filter((w) => isBeingAdjusted(w) && w.date >= userLocalToday && !anchoredIds.includes(w.id))
      .map((w) => w.id)
  })
  const lockedSessions = [...anchoredSessions, ...ownSessions, ...adjustedSessions].sort(
    (a, b) => a.date.getTime() - b.date.getTime()
  )
  const lockedDays = new Set(lockedSessions.map((w) => formatDateUTC(w.date)))

  // 3. Build Prompt
  const rhythmLabel = describeRecoveryRhythm(block.plan.recoveryRhythm)

  const events = goal?.events ?? []
  // A plan made by its length ends right after its last week, which is the date of no goal.
  const { startDate: planStart, targetDate: planEnd } = block.plan
  const endsByLength =
    planStart && planEnd && calendarDaysBetween(planStart, planEnd) === totalPlanWeeks * 7
  const planGoalDate = endsByLength ? null : planEnd
  // A goal for an event can have its date only as the end of the plan. Of other goals that is a deadline.
  const raceDate =
    goal && (goalRaceDate(goal) ?? (goal.type === 'EVENT' ? planGoalDate : undefined))
  const deadline = goal?.targetDate ?? planGoalDate
  const hasRace = events.length > 0 || Boolean(raceDate)
  let eventsList = `- None. This goal has no race, so do not mention one, and plan no taper or peak for one.${deadline ? `\n- Target date of the goal (no race): ${formatStoredDay(deadline, timezone)}` : ''}`
  if (events.length > 0) eventsList = events.map((e) => `- ${describeRace(e)}`).join('\n')
  else if (raceDate) eventsList = `- Primary Event Date: ${formatStoredDay(raceDate, timezone)}`

  const goalTarget =
    goal &&
    describeGoalTarget(goal, {
      availability,
      profile: { ftp: user?.ftp, weight: effectiveWeight.value }
    })
  const raceGap = describePlanRaceGap(block.plan, goal, timezone, userLocalToday)
  const goalContext = goal
    ? `TRAINING GOAL:
- Goal Title: ${goal.title}
- Goal Type: ${goal.type}${goalTarget && `\n- ${goalTarget}`}
- Events:
${eventsList}${raceGap && `\n- ${raceGap}`}
${multiDayEventGuidance(events)}`
    : `TRAINING PLAN (no goal or event is set, so follow the plan itself):
- Plan Name: ${block.plan.name || 'Training Plan'}
- Plan Description: ${block.plan.description || 'None'}`

  // The two days before a race can fall into the block before the race's own.
  const daysToSchedule = new Set(
    weekSchedules.flatMap((week) => week.validDays.map((day) => formatDateUTC(day)))
  )
  const dayAfterTapers = new Date(blockEnd.getTime() + (B_RACE_TAPER_DAYS[0] + 1) * 86400000)
  const bRaces = await prisma.event.findMany({
    where: {
      userId,
      priority: 'B',
      date: { gte: weekSchedules[0]?.startDate, lt: dayAfterTapers }
    },
    orderBy: { date: 'asc' },
    select: { title: true, date: true }
  })
  const bRaceTapers = bRaces.flatMap((e) => {
    const taperDays = B_RACE_TAPER_DAYS.map((back) =>
      formatDateUTC(new Date(new Date(e.date).getTime() - back * 24 * 60 * 60 * 1000))
    ).filter((day) => daysToSchedule.has(day))
    return taperDays.length
      ? [`${e.title} (${formatDateUTC(new Date(e.date))}): taper on ${taperDays.join(' and ')}`]
      : []
  })
  const bRaceInstruction = bRaceTapers.length
    ? `- **B-RACE HANDLING**: Implement a "Mini-Taper" before these B-priority races while maintaining the overall block goal. ${bRaceTapers.join('; ')}.\n`
    : ''

  const planSports = planSportsOf((block.plan as any).activityTypes)
  const sports = planSports ?? ['Ride']
  const allowedTypesString = sports.join(', ')
  const recoveryTypes = sports.filter((sport) => sport !== 'Gym')

  const allowedBlockTypes = TRAINING_BLOCK_TYPES.map((t) => `- ${t.value}: ${t.description}`).join(
    '\n'
  )
  const allowedFocuses = TRAINING_BLOCK_FOCUSES.map((f) => `- ${f.value}: ${f.description}`).join(
    '\n'
  )

  const customInstructions = (block.plan as any).customInstructions || ''

  // Fixed limits, which the check of the answer below holds the weeks to.
  const limitsOf = (schedule: { startDate: Date; endDate: Date }) =>
    limitsForRecovery(
      generatedWeekLimits(recentTraining, {
        weeksAhead: weeksAhead(userLocalToday, schedule.endDate),
        hasPlanTargets: true
      }),
      recentTraining,
      recoveryNeedOf(schedule)
    )
  const longRunRule =
    recentTraining && sports.includes('Run')
      ? `- **LONGEST RUN**: Because of how far the athlete has run lately, no single run may last longer than: ${weekSchedules
          .map((week) => `Week ${week.weekNumber}: ${limitsOf(week).maxRunMinutes} mins`)
          .join(', ')}. These are limits, no targets.\n`
      : ''

  const prompt = `You are a **${aiSettings.aiPersona}** expert endurance coach designing a specific mesocycle (training block) for an athlete.
Adapt your tone and structure reasoning to match your **${aiSettings.aiPersona}** persona.
Preferred Language: ${user?.language || 'English'} (CRITICAL: ALL labels, explanations, reasoning, and workout descriptions MUST be written in this language)
Distance Units: ${formatPromptDistanceUnitRule(user?.distanceUnits)}

CURRENT CONTEXT:
- Date: ${localDate}
- Timezone: ${timezone}

ATHLETE PROFILE:
${formatAthleteIdentity(aiSettings)}
- Age: ${userAge || 'Unknown'}
- Sex: ${user?.sex || 'Unknown'}
- Height: ${formatPromptHeight(user?.height, user?.heightUnits)}
- FTP: ${user?.ftp || 'Unknown'} W
- Weight: ${formatPromptWeight(effectiveWeight.value, user?.weightUnits)}
- Coach Persona: ${aiSettings.aiPersona}
- Allowed Workout Types: ${allowedTypesString} (ONLY schedule these types + Rest/Recovery)
${athleteProfileContext}
${aiSettings.aiContext ? `USER PROVIDED CONTEXT / ABOUT ME / SPECIAL INSTRUCTIONS:\n${aiSettings.aiContext}\n` : ''}

CURRENT FITNESS STATUS (Source of Truth):
${
  currentFitness.day === null
    ? NO_TRAINING_HISTORY
    : `- CTL (Fitness): ${currentFitness.ctl.toFixed(1)}
- ATL (Fatigue): ${currentFitness.atl.toFixed(1)}
- TSB (Form): ${currentFitness.tsb.toFixed(1)}
- Status: ${currentFitness.formStatus.description}`
}
${formatHealthEvents(recoveryState.events, timezone)}${HEALTH_SAFETY_RULES}
${
  customInstructions
    ? `ATHLETE CUSTOM INSTRUCTIONS & CONSTRAINTS (IMPORTANT):
${customInstructions}
NOTE: These instructions take precedence over "Allowed Workout Types" or standard scheduling rules. If the athlete asks for a specific workout type not listed above, include it.
`
    : ''
}
${goalContext}
- Strategy: ${block.plan.strategy || 'Not set'}

TRAINING PLAN OVERVIEW (Macrocycle):
Total Duration: ${totalPlanWeeks} weeks
Training Rhythm: ${rhythmLabel}
${planOverview}

CURRENT BLOCK CONTEXT:
- Block Name: "${block.name}"
- Phase Type: ${block.type} (e.g. Base, Build, Peak)
- Primary Focus: ${block.primaryFocus}
- Duration: ${block.durationWeeks} weeks
- Global Timeline: Weeks ${globalWeekStart}-${globalWeekEnd} of ${totalPlanWeeks}
- Start Date: ${formatDateUTC(block.startDate)}
- Progression Logic: ${block.progressionLogic || 'Standard linear progression'}
- Recovery Weeks: ${recoveryWeeks}

VOLUME TARGETS (Baseline from Plan Wizard):
${volumeTargets}${breakNote}${recoveryNote}
*These are HARD weekly duration budgets chosen by the athlete. The sum of all workout durations in a week MUST be within ±10% of that week's target. Never exceed it, and reduce recovery weeks accordingly.*

WEEKLY SCHEDULE CONSTRAINTS (Explicit Dates):
${calendarContext}
*Strictly follow this schedule. Only generate workouts for the days listed above for each week. If a week has "No valid training days", generate an empty week or rest.*
${
  interruptions.length
    ? `
CALENDAR NOTES FOR THIS PERIOD (entered by the athlete):
${describeInterruptions(interruptions)}
SICK and INJURED days get no workout and their load is not moved to other days. A HOLIDAY blocks no day, but take it into account.
`
    : ''
}
TRAINING AVAILABILITY (when athlete can train):
${availabilitySummary || 'No availability set - assume flexible schedule'}
*Availability slots are windows when the athlete CAN train — they are NOT sessions to fill. Schedule only as many sessions as the weekly volume budget allows; most days should use at most one slot.*

LOCKED/ANCHOR WORKOUTS (DO NOT CHANGE OR REPLACE):
${
  lockedSessions.length > 0
    ? lockedSessions
        .map(
          (w) =>
            `- ${formatDateUTC(w.date)}: ${w.title} (${w.type}, ${Math.round((w.durationSec || 0) / 60)}min) - KEEP THIS.`
        )
        .join('\n')
    : 'None'
}

INSTRUCTIONS:
Generate a detailed daily training plan for each week in this block (${block.durationWeeks} weeks).
- **TRAINING RHYTHM**: The athlete is on a ${rhythmLabel} rhythm.
  - For LOADING weeks: Focus on progressive overload, increasing difficulty slightly each week.
  - For RECOVERY weeks: Focus on shedding fatigue with significantly reduced volume and low intensity.
- **LOAD PROGRESSION CAPS**:
  - Keep week-to-week load increases conservative unless athlete context strongly supports aggressive loading.
  - Prioritize sustainable progression over maximal overload.
- **WEEK NUMBERING**: You MUST use block-relative week numbers (1, 2, 3...) in your response, matching the numbering in the "WEEKLY SCHEDULE CONSTRAINTS" below.
- **RESPECT LOCKED WORKOUTS**: You MUST include the "LOCKED/ANCHOR WORKOUTS" in your plan on their specific days. Do not add other workouts on those days. Account for their TSS.
- **RESPECT AVAILABILITY**: Do not schedule sessions on days marked as rest day or outside declared slots, unless athlete custom instructions explicitly override this.
${bRaceInstruction}${longRunRule}- ONLY use the "Allowed Workout Types" listed above, UNLESS the athlete's custom instructions explicitly request otherwise (Custom Instructions take precedence).
- Ensure progressive overload from week 1 to ${block.durationWeeks - 1}.
- Ensure the recovery week (if applicable) has clearly reduced volume and intensity versus prior loading weeks.
- Quantify recovery intent in your rationale (what was reduced and why).
- ${SESSION_LOAD_RULE}
- Workout types: ${allowedTypesString}, Rest. DO NOT use generic types like "Active Recovery" - map recovery sessions to ${recoveryTypes.length ? `a light ${recoveryTypes.join('/')} or ` : ''}Rest.${textSessionRule(sports)}
- Start each week on a Monday.
- Provide a summary for each week explaining the focus and volume.
- Explicitly connect each week focus to ${hasRace ? 'event demands and ' : ''}phase goals (base/build/peak/taper).
- Manage hard session spacing to avoid clustering high neuromuscular and metabolic stress on consecutive days.
- **Weekly Focus Details:**
  - focus_key: MUST be selected from the "ALLOWED FOCUS KEYS" list below.
  - focus_label: A friendly, descriptive title for the week.

ALLOWED FOCUS KEYS:
${allowedFocuses}

ALLOWED BLOCK TYPES:
${allowedBlockTypes}

OUTPUT FORMAT:
Return valid JSON matching the schema provided.`

  // 4. Generate with Gemini
  logger.log(`[GenerateBlock] Prompting Gemini (${aiSettings.aiModelPreference})...`, {
    blockId,
    userId
  })
  // A run takes at most one unit of the allowance, so a corrective retry is not counted.
  // The same goes for a new attempt after one that failed once the model had answered.
  const { sharesUnitSince } = payload
  let isQuotaCounted = Boolean(sharesUnitSince) || payload.countsTowardQuota === false
  if (!isQuotaCounted) {
    // Only a new attempt of this run looks: another request for the same block takes its own unit.
    isQuotaCounted = await hasRetriedRunUsage({
      userId,
      entityId: blockId,
      operation: 'weekly_plan_generation',
      requestedAt: payload.requestedAt,
      attempt: context
    })
  }
  const generateWeeks = async (promptText: string) => {
    const weeks = await generateStructuredAnalysis<any>(
      promptText,
      // Instructions can ask for a sport that the plan does not have.
      blockSchemaFor([
        ...new Set([...(planSports ?? DEFAULT_PLAN_SPORTS), ...namedPlanSports(customInstructions)])
      ]),
      aiSettings.aiModelPreference,
      {
        userId,
        operation: 'generate_training_block',
        usageOperation: 'weekly_plan_generation',
        counted: !isQuotaCounted,
        entityType: 'TrainingBlock',
        entityId: blockId,
        onUsageLogged: async (usageId) => {
          if (!sharesUnitSince) return
          await takeActivationUnit({
            userId,
            trainingPlanId: block.trainingPlanId,
            usageId,
            since: new Date(sharesUnitSince)
          }).catch((error) => {
            // The athlete has an answer from the model, which is worth more than the count.
            logger.error('[GenerateBlock] Failed to count the activation', { error, blockId })
          })
        }
      }
    )
    isQuotaCounted = true
    return weeks
  }

  // 4.5 Validate the generated schedule against the wizard's weekly volume budgets.
  // One corrective retry; if the model still over-schedules, clamp deterministically
  // so a week can never persist at a multiple of the athlete's chosen volume. (CW-316)
  const weekTargets: WeekVolumeTarget[] = weekSchedules.map((schedule) => {
    const original = block.weeks.find((w) => w.weekNumber === schedule.weekNumber)
    const freeDays = schedule.validDays.filter(
      (d) => isFree(d) && !lockedDays.has(formatDateUTC(d))
    )
    return {
      weekNumber: schedule.weekNumber,
      volumeTargetMinutes: null,
      ...(original && targetsNow(original)),
      isRecovery: original?.isRecovery,
      allowedDaysOfWeek: original && isRestWeek(original) ? [] : freeDays.map((d) => d.getUTCDay()),
      ...limitsOf(schedule),
      ...lockedLoad(lockedSessions, schedule, userLocalToday),
      isRestFine: recoveryNeedOf(schedule)?.isRestFine,
      allowsRest:
        // Rest is a good answer then, and the lowered target the most that is fine.
        recoveryNeedOf(schedule)?.isRestFine ||
        schedule.validDays.filter(
          (d) => isRaceFree(d) && !isInterrupted(formatDateUTC(d), interruptions)
        ).length < 7 ||
        mentionsRest(customInstructions) ||
        freeDays.every((d) =>
          isMarkedUnavailable(availability.find((a: any) => a.dayOfWeek === d.getUTCDay()))
        )
    }
  })

  const isRestAskedFor = (weekNumber: number) =>
    asksForRestWeek(customInstructions, [weekNumber, globalWeekStart + weekNumber - 1])

  // A week without sessions would lose its workouts and get no new ones, so no answer with a
  // missing or empty week is saved.
  const resolveWeeks = (answer: { weeks?: GeneratedBlockWeek[] }) =>
    resolveGeneratedWeeks(
      // The checks below need the true load. One that is too high is for them to refuse.
      withHonestLoads(answer.weeks || [], { raiseOnly: true }),
      weekTargets,
      globalWeekStart
    )
  let generated = resolveWeeks(await generateWeeks(prompt))
  let isRetried = false
  if (generated.missing.length > 0) {
    logger.warn('[GenerateBlock] Generated weeks are incomplete, retrying with feedback', {
      blockId,
      missing: generated.missing
    })
    const feedback = formatMissingWeeksFeedback(generated.missing, weekSchedules.length)
    generated = resolveWeeks(await generateWeeks(`${prompt}\n\n${feedback}`))
    isRetried = true
    // A week with few days can have an empty answer, as the last days before a Monday: it must not
    // cost the athlete the whole block, and keeps the sessions that it has.
    const unusable = generated.missing.filter(
      (number) =>
        !generated.weeks.some((week) => week.weekNumber === number) ||
        !(
          isRestAskedFor(number) ||
          recoveryWeek(number) ||
          weekTargets.find((target) => target.weekNumber === number)?.allowsRest
        )
    )
    if (unusable.length > 0) {
      throw new Error(`AI returned no usable entry for week ${unusable.join(', ')}`)
    }
  }
  let generatedWeeks = generated.weeks

  let volumeViolations = validateGeneratedBlockWeeks(generatedWeeks, weekTargets)
  if (volumeViolations.length > 0) {
    logger.warn('[GenerateBlock] Generated weeks violate volume budgets', {
      blockId,
      violations: volumeViolations.map((v) => v.kind),
      isRetried
    })

    // Two calls are what the run has time for.
    if (!isRetried) {
      const retry = resolveWeeks(
        await generateWeeks(`${prompt}\n\n${formatViolationsFeedback(volumeViolations)}`)
      )
      if (retry.missing.length === 0) {
        generatedWeeks = retry.weeks
        volumeViolations = validateGeneratedBlockWeeks(generatedWeeks, weekTargets)
      }
    }

    if (volumeViolations.length > 0) {
      const { weeks: clampedWeeks, adjustments } = clampGeneratedBlockWeeks(
        generatedWeeks,
        weekTargets
      )
      generatedWeeks = clampedWeeks
      logger.warn('[GenerateBlock] Still over budget - clamped weeks deterministically', {
        blockId,
        adjustmentCount: adjustments.length
      })
      if (staysOverLoaded(generatedWeeks, weekTargets)) {
        throw new Error('AI returned sessions that do not fit the weekly targets')
      }
    }
  }

  generatedWeeks = withHonestLoads(generatedWeeks)

  logger.log('Persisting generated plan...', { weeksCount: generatedWeeks.length })

  // Completed, linked and past workouts are the athlete's history: they are never
  // replaced, only moved to the new week that covers their date.
  let keptWorkouts: Array<{
    id: string
    date: Date
    type: string | null
    managedBy: string
    startTime: string | null
    durationSec: number | null
    tss: number | null
    completed: boolean | null
    completionStatus: string | null
    completedWorkouts?: Recording[]
    externalId: string
    category: string | null
  }> = []

  const workoutIdsToStructure: string[] = []
  const createdExternalIds: string[] = []
  const intervalsDeleteItems: SyncQueue[] = []

  let endedPlanRemovals = 0

  try {
    const changedDates: Date[] = []
    const isSaved = await prisma.$transaction(
      async (tx) => {
        await lockUser(tx, userId)
        // Verify block still exists (it might have been deleted while Gemini was thinking)
        const currentBlock = await tx.trainingBlock.findUnique({
          where: { id: blockId },
          select: { trainingPlanId: true }
        })

        if (!currentBlock) {
          logger.warn('[GenerateBlock] Block was deleted during generation, skipping persistence', {
            blockId
          })
          return false
        }

        // Ending a plan clears its future workouts, so nothing may be added to it afterwards.
        // The lock makes a plan that is being ended right now wait for this save, or the reverse.
        const [plan] = await tx.$queryRaw<Array<{ status: string; isTemplate?: boolean }>>`
          SELECT "status", "isTemplate" FROM "TrainingPlan"
          WHERE "id" = ${currentBlock.trainingPlanId} FOR SHARE`
        if (!plan || hasPlanEnded(plan.status) || isPreviewOnlyPlan(plan)) {
          logger.warn(
            '[GenerateBlock] The plan is no longer active after generation, skipping persistence',
            {
              blockId
            }
          )
          return false
        }

        // The week dates below come from the block as it was before the generation. A new attempt
        // starts from the changed block.
        await tx.$queryRaw`SELECT "id" FROM "TrainingBlock" WHERE "id" = ${blockId} FOR UPDATE`
        const lockedBlock = await tx.trainingBlock.findUnique({
          where: { id: blockId },
          select: { startDate: true, durationWeeks: true }
        })
        if (
          !lockedBlock ||
          lockedBlock.durationWeeks !== block.durationWeeks ||
          lockedBlock.startDate.getTime() !== block.startDate.getTime()
        ) {
          throw new Error('The training block changed during its generation')
        }

        // Clear existing
        const existingWeeks = await tx.trainingWeek.findMany({
          where: { blockId },
          select: {
            id: true,
            weekNumber: true,
            volumeTargetMinutes: true,
            tssTarget: true,
            updatedAt: true,
            isRecovery: true,
            focus: true,
            focusKey: true,
            focusLabel: true,
            explanation: true
          }
        })
        // After a restart of the worker, two attempts can run at once.
        if (requestedAt && existingWeeks.some(isOfThisRun)) {
          logger.warn('[GenerateBlock] Another attempt has saved the block, skipping persistence', {
            blockId
          })
          return false
        }

        const weekIds = existingWeeks.map((w) => w.id)
        // The day can have changed while the model answered. What is past by now stays.
        const currentDay = getUserLocalDate(timezone)
        const keptIds = [...anchoredIds, ...adjustedSessions.map((w) => w.id)]
        const keptRaceIds = new Set<string>()
        let blockWorkoutIds = new Set<string>()

        // From here on the block has a schedule of its own, which replaces what is left of an
        // earlier plan and what recommendations read about the weeks as they were.
        const firstOpenDay = currentDay > firstBlockDay ? currentDay : firstBlockDay
        if (firstOpenDay <= blockEnd) {
          const cleared = await clearEndedPlans(
            tx,
            userId,
            { from: firstOpenDay, to: blockEnd },
            anchoredIds
          )
          changedDates.push(...cleared.dates)
          endedPlanRemovals = cleared.queuedRemovals
          await endGeneratedWeeks(tx, userId, currentBlock.trainingPlanId, firstOpenDay, blockEnd)
        }

        if (weekIds.length > 0) {
          // What the athlete completes or takes over from here on waits for this save, so the
          // events queued for removal are those of the workouts that are deleted.
          const lockedWorkouts = await tx.$queryRaw<Array<{ id: string; createdAt: Date }>>`
            SELECT "id", "createdAt" FROM "PlannedWorkout"
            WHERE "trainingWeekId" = ANY(${weekIds}) OR "id" = ANY(${anchoredIds})
            ORDER BY "id" FOR UPDATE`

          blockWorkoutIds = new Set(lockedWorkouts.map((w) => w.id))

          // Races stay, and so does what the athlete moved to another day in the meantime or is
          // having adjusted.
          const seenDates = new Map(
            block.weeks.flatMap((week) =>
              (week.workouts ?? []).map((w) => [w.id, w.date.getTime()] as const)
            )
          )
          // One that was there before and is new to these weeks was moved into them.
          const movedInIds = lockedWorkouts
            .filter((w) => !seenDates.has(w.id) && w.createdAt < readAt)
            .map((w) => w.id)
          const existingIds = [...seenDates.keys(), ...movedInIds]
          const seenWorkouts =
            existingIds.length > 0
              ? await tx.plannedWorkout.findMany({
                  where: { id: { in: existingIds }, userId, managedBy: { not: 'USER' } },
                  select: {
                    id: true,
                    date: true,
                    externalId: true,
                    category: true,
                    managedBy: true,
                    structureGenerationRuns: RUNNING_ADJUSTMENTS
                  }
                })
              : []
          const raceIds = await findRaceIds(
            tx,
            userId,
            seenWorkouts.map((w) => w.externalId)
          )
          for (const workout of seenWorkouts) {
            if (isAthleteRace(workout, raceIds)) keptRaceIds.add(workout.id)
          }
          keptIds.push(
            ...seenWorkouts
              .filter(
                (w) =>
                  w.date.getTime() !== seenDates.get(w.id) ||
                  keptRaceIds.has(w.id) ||
                  isBeingAdjusted(w)
              )
              .map((w) => w.id)
          )

          keptWorkouts = await tx.plannedWorkout.findMany({
            where: {
              trainingWeekId: { in: weekIds },
              OR: [
                { completed: true },
                { completionStatus: { in: ['COMPLETED', 'SKIPPED'] } },
                { completedWorkouts: { some: { isDuplicate: false } } },
                { date: { lt: currentDay } }
              ]
            },
            select: {
              id: true,
              date: true,
              type: true,
              managedBy: true,
              startTime: true,
              durationSec: true,
              tss: true,
              completed: true,
              completionStatus: true,
              externalId: true,
              category: true,
              completedWorkouts: RECORDINGS
            }
          })
          const historyRaceIds = await findRaceIds(
            tx,
            userId,
            keptWorkouts.flatMap((w) => w.externalId ?? [])
          )
          for (const workout of keptWorkouts) {
            if (isAthleteRace(workout, historyRaceIds)) keptRaceIds.add(workout.id)
          }
        }

        // The athlete can move a kept workout to another day while the model answers.
        const currentAnchors = keptIds.length
          ? await tx.plannedWorkout.findMany({
              where: { id: { in: keptIds }, userId },
              select: {
                id: true,
                date: true,
                type: true,
                category: true,
                durationSec: true,
                tss: true,
                completed: true,
                completionStatus: true,
                completedWorkouts: RECORDINGS
              }
            })
          : []

        // Read again, because the athlete can add or take over sessions while the model answers.
        const currentOwn = await findOwnSessions(tx, {
          userId,
          from: firstOpenDay,
          to: blockEnd,
          exceptIds: [...keptIds, ...(payload.leftOutWorkoutIds ?? [])],
          knownIds: ownSessions.map((w) => w.id)
        })

        // The athlete can also change when they can train.
        const currentAvailability = await availabilityRepository.getFullSchedule(userId, tx)

        // The athlete can move a race into the block while the model answers.
        const currentEventDays = await loadEventDays(
          tx,
          userId,
          weekSchedules[0]!.startDate,
          blockEnd
        )

        // Or enter an illness
        const currentNotes = await loadInterruptions(
          tx,
          userId,
          weekSchedules[0]!.startDate,
          blockEnd
        )

        const canTakeSession = (day: Date) =>
          day >= currentDay &&
          !currentEventDays.has(formatDateUTC(day)) &&
          !isIllOrInjured(formatDateUTC(day), currentNotes) &&
          !isUnavailable(day, currentAvailability) &&
          ![...currentAnchors, ...currentOwn].some(
            (anchor) => !isPlannedNote(anchor) && formatDateUTC(anchor.date) === formatDateUTC(day)
          )

        // The answer was checked against the weeks from before the generation. It must also fit
        // the targets and the sessions that the athlete has changed or moved meanwhile. A race is
        // no session of the plan, unless the athlete chose to build the week around it.
        // What was done or stays as history takes its part of the week too.
        const lockedNow = [
          ...currentAnchors,
          ...currentOwn,
          ...keptWorkouts.filter(
            ({ id }) => ![...currentAnchors, ...currentOwn].some((locked) => locked.id === id)
          )
        ].filter(
          (workout) =>
            !isPlannedNote(workout) &&
            (anchoredIds.includes(workout.id) || !keptRaceIds.has(workout.id))
        )
        // Don't prescribe again what the athlete already did or skipped that day.
        const isAlreadyDone = (day: Date, type: string) =>
          keptWorkouts.some(
            (kept) =>
              kept.managedBy !== 'USER' &&
              !isPlannedNote(kept) &&
              kept.type === type &&
              formatDateUTC(kept.date) === formatDateUTC(day)
          )
        const currentTargets = weekTargets.map((target) => {
          const schedule = weekSchedules.find((s) => s.weekNumber === target.weekNumber)!
          const current = existingWeeks.find((w) => w.weekNumber === target.weekNumber)
          return {
            ...target,
            ...(current && {
              ...targetsNow(current),
              isRecovery: current.isRecovery
            }),
            allowedDaysOfWeek: schedule.validDays
              .filter(canTakeSession)
              .map((day) => day.getUTCDay()),
            ...lockedLoad(lockedNow, schedule, currentDay)
          }
        })
        // Left out before the clamp, so that they shorten no other session.
        const newSessions = generatedWeeks.map((week) => {
          const schedule = weekSchedules.find((s) => s.weekNumber === week.weekNumber)
          return {
            ...week,
            workouts: week.workouts?.filter((workout) => {
              const day = schedule?.validDays.find((d) => d.getUTCDay() === workout.dayOfWeek)
              return !day || !isAlreadyDone(day, normalizeGeneratedWorkoutType(workout.type))
            })
          }
        })
        const weeksToSave = clampGeneratedBlockWeeks(newSessions, currentTargets).weeks
        if (staysOverLoaded(weeksToSave, currentTargets)) {
          throw new Error('AI returned sessions that do not fit the weekly targets')
        }

        // Only now is it known what the weeks get, and nothing has been removed from them yet.
        const leftWorkouts: Array<{ id: string; date: Date }> = []
        if (weekIds.length > 0) {
          const replacementWhere = {
            trainingWeekId: { in: weekIds },
            id: { notIn: [...(anchorWorkoutIds || []), ...keptIds] },
            managedBy: { not: 'USER' },
            // The opposite of the kept rows above, checked again by the delete itself.
            AND: [
              { OR: [{ completed: false }, { completed: null }] },
              { completionStatus: { notIn: ['COMPLETED', 'SKIPPED'] } },
              { completedWorkouts: { none: { isDuplicate: false } } },
              { date: { gte: currentDay } }
            ]
          }
          const replaceable = await tx.plannedWorkout.findMany({
            where: replacementWhere,
            select: {
              id: true,
              userId: true,
              externalId: true,
              date: true,
              managedBy: true,
              publishTargets: PUBLISHED_EVENT_TARGETS
            }
          })

          // A week that would get no session, without a reason for it, keeps those it has.
          const emptyWeeks = weekSchedules.filter((schedule, i) => {
            const week = weeksToSave.find((w) => w.weekNumber === schedule.weekNumber)
            const target = currentTargets[i]!
            return (
              !isRestAskedFor(schedule.weekNumber) &&
              !leavesNoRoomForLoad(target) &&
              lacksSessions(week ?? { weekNumber: schedule.weekNumber }, target)
            )
          })
          for (const { weekNumber, startDate, endDate } of emptyWeeks) {
            const left = replaceable.filter((w) => w.date >= startDate && w.date <= endDate)
            leftWorkouts.push(...left)
            // Neither rest entries nor a text about them next to the sessions that stay.
            const week = weeksToSave.find((w) => w.weekNumber === weekNumber)
            if (week && left.length > 0) {
              week.workouts = []
              const before = existingWeeks.find((w) => w.weekNumber === weekNumber)
              if (before?.explanation) week.explanation = before.explanation
            }
            if (
              left.length === 0 &&
              !recoveryWeek(weekNumber) &&
              !weekTargets.find((t) => t.weekNumber === weekNumber)?.allowsRest
            ) {
              throw new Error(`AI returned no usable session for week ${weekNumber}`)
            }
          }
          const leftIds = leftWorkouts.map((w) => w.id)
          const replacedWorkouts = replaceable.filter((w) => !leftIds.includes(w.id))
          replacementWhere.id.notIn.push(...leftIds)
          changedDates.push(...replacedWorkouts.map((workout) => workout.date))

          // Keep remote identities durable before deleting rows and cascading targets.
          for (const workout of replacedWorkouts) {
            const externalId = getPublishedEventId(workout)
            if (!externalId) continue

            const queued = await tx.syncQueue.create({
              data: {
                userId: workout.userId,
                entityType: 'planned_workout',
                entityId: workout.id,
                operation: 'DELETE',
                structureRevision: null,
                payload: { externalId },
                status: 'PENDING',
                attempts: 0
              }
            })
            intervalsDeleteItems.push(queued)
          }

          await tx.plannedWorkout.updateMany({
            where: {
              id: {
                in: [
                  ...(anchorWorkoutIds || []),
                  ...keptIds,
                  ...leftIds,
                  ...keptWorkouts.map((w) => w.id)
                ]
              },
              trainingWeekId: { in: weekIds }
            },
            data: { trainingWeekId: null }
          })
          await tx.plannedWorkout.updateMany({
            where: {
              trainingWeekId: { in: weekIds },
              id: { notIn: anchorWorkoutIds || [] },
              managedBy: 'USER'
            },
            data: { trainingWeekId: null }
          })
          await tx.plannedWorkout.deleteMany({
            where: replacementWhere
          })
          await tx.trainingWeek.deleteMany({ where: { blockId } })
        }

        // What stays on these days keeps its time; new workouts go around it.
        const firstDay = weekSchedules[0]?.startDate
        const lastDay = weekSchedules.at(-1)?.endDate
        const booked = hasStartTimes(currentAvailability, user?.defaultWorkoutStartTime)
          ? await tx.plannedWorkout.findMany({
              where: { userId, date: withNeighbourDays(firstDay!, lastDay!) },
              select: BOOKED_WORKOUT_FIELDS
            })
          : []
        const pickStartTime = createStartTimePicker({
          availability: currentAvailability,
          defaultStartTime: user?.defaultWorkoutStartTime,
          booked,
          timezone
        })

        // 5. Create New Weeks
        for (let i = 0; i < weekSchedules.length; i++) {
          const schedule = weekSchedules[i]
          if (!schedule) continue
          const globalWeekNumber = globalWeekStart + i

          const weekData = weeksToSave.find((w) => w.weekNumber === schedule.weekNumber)

          // Validate Focus Key
          let focusKey = (weekData?.focus_key || '').toUpperCase()
          const isValidKey = TRAINING_BLOCK_FOCUSES.some((f) => f.value === focusKey)
          if (!isValidKey) focusKey = block.primaryFocus.replace(/_WITH_RACE.*/, '')

          let focusLabel = weekData?.focus_label || weekData?.focus_key || 'Training Week'

          // Wizard-defined targets are the source of truth; the AI's self-reported
          // volume target can silently diverge from what it actually scheduled. (CW-316)
          // Read again above, because the athlete can change them during the generation.
          const originalWeek = existingWeeks.find((w) => w.weekNumber === schedule.weekNumber)
          const weekBefore = block.weeks.find((w) => w.weekNumber === schedule.weekNumber)
          if (originalWeek?.focusKey && originalWeek.focusKey !== weekBefore?.focusKey) {
            focusKey = originalWeek.focusKey
            focusLabel = originalWeek.focusLabel || focusKey
          }
          // The generation writes the same text to `focus` and `focusLabel`, and a choice of the
          // athlete only to the second one. A difference marks the choice, so it is kept.
          const isChosenFocus = Boolean(
            originalWeek?.focusKey &&
            originalWeek.focusLabel &&
            originalWeek.focusLabel !== originalWeek.focus
          )
          const isOver = schedule.endDate < currentDay
          const keepsFocus = isChosenFocus || Boolean(isOver && originalWeek?.focusKey)
          if (originalWeek?.focusKey && keepsFocus) {
            focusKey = originalWeek.focusKey
            focusLabel = originalWeek.focusLabel || focusKey
          }

          const createdWeek = await tx.trainingWeek.create({
            data: {
              id: runWeekId(schedule.weekNumber),
              blockId,
              weekNumber: schedule.weekNumber,
              startDate: schedule.startDate,
              endDate: schedule.endDate,
              focus: keepsFocus ? (originalWeek?.focus ?? null) : focusLabel,
              focusKey: focusKey,
              focusLabel: focusLabel,
              explanation:
                (isOver && originalWeek?.explanation) ||
                weekData?.explanation ||
                'Weekly progression.',
              // Without a stored target, the sessions give one: a stored 0 would read as a week off.
              volumeTargetMinutes:
                originalWeek?.volumeTargetMinutes ??
                weekData?.volumeTargetMinutes ??
                weekData?.workouts?.reduce((acc, w) => acc + (w.durationMinutes || 0), 0) ??
                0,
              tssTarget:
                (originalWeek && ownTssTarget(originalWeek)) ??
                originalWeek?.tssTarget ??
                (weekData ? weekScheduledTss(weekData, currentTargets[i]!) : 0),
              isRecovery:
                originalWeek?.isRecovery ?? (focusKey === 'RECOVERY' || focusKey === 'TAPER')
            }
          })

          const weekStartStr = formatDateUTC(schedule.startDate)
          const weekEndStr = formatDateUTC(schedule.endDate)
          const weekKept = keptWorkouts.filter((kept) => {
            const keptDateStr = formatDateUTC(kept.date)
            return keptDateStr >= weekStartStr && keptDateStr <= weekEndStr
          })
          if (weekKept.length > 0) {
            await tx.plannedWorkout.updateMany({
              where: { id: { in: weekKept.map((w) => w.id) } },
              data: { trainingWeekId: createdWeek.id }
            })
          }

          // An own session stays in the plan only if it was a part of this block.
          const linkable = [
            ...currentAnchors,
            ...leftWorkouts,
            ...currentOwn.filter((w) => blockWorkoutIds.has(w.id))
          ]
          if (linkable.length > 0) {
            const weekAnchors = linkable.filter((anchor) => {
              const anchorDateStr = formatDateUTC(anchor.date)
              return schedule.validDays.some((d) => formatDateUTC(d) === anchorDateStr)
            })
            if (weekAnchors.length > 0) {
              await tx.plannedWorkout.updateMany({
                where: { id: { in: weekAnchors.map((w) => w.id) } },
                data: { trainingWeekId: createdWeek.id }
              })
            }
          }

          if (!weekData) {
            logger.warn('[GenerateBlock] No AI data found for week, created skeleton only', {
              weekNumber: schedule.weekNumber,
              globalWeekNumber
            })
            continue
          }

          // The athlete can set the week to 0 hours while the model answers.
          if (originalWeek && isRestWeek(originalWeek)) continue

          if (weekData.workouts && Array.isArray(weekData.workouts)) {
            const workoutsToCreate = weekData.workouts
              .map((workout: any, index: number) => {
                const targetDate = schedule.validDays.find(
                  (d) => d.getUTCDay() === workout.dayOfWeek
                )
                if (!targetDate || !canTakeSession(targetDate)) return null

                const type = normalizeGeneratedWorkoutType(workout.type)
                return {
                  userId,
                  trainingWeekId: createdWeek.id,
                  date: targetDate,
                  startTime: pickStartTime(targetDate, type, (workout.durationMinutes || 0) * 60),
                  title: workout.title,
                  description: workout.description,
                  type,
                  durationSec: (workout.durationMinutes || 0) * 60,
                  tss: workout.tssEstimate,
                  workIntensity: INTENSITY_SCORES[workout.intensity] ?? 0.5,
                  externalId: `ai-gen-${createdWeek.id}-${workout.dayOfWeek}-${index}-${Date.now()}`,
                  category: 'WORKOUT',
                  managedBy: 'COACH_WATTS',
                  syncStatus: 'LOCAL_ONLY'
                }
              })
              .filter((workout) => workout !== null)

            if (workoutsToCreate.length > 0) {
              await tx.plannedWorkout.createMany({ data: workoutsToCreate })
              changedDates.push(...workoutsToCreate.map((workout: any) => workout.date))
              createdExternalIds.push(...workoutsToCreate.map((workout: any) => workout.externalId))

              if (structureWeekNumber === schedule.weekNumber) {
                const justCreated = await tx.plannedWorkout.findMany({
                  where: {
                    userId,
                    externalId: { in: workoutsToCreate.map((workout: any) => workout.externalId) },
                    type: { notIn: ['Rest', 'Active Recovery'] }
                  },
                  select: { id: true }
                })
                workoutIdsToStructure.push(...justCreated.map((w) => w.id))
              }
            }
          }
        }
        return true
      },
      { timeout: 40000 }
    )
    if (!isSaved) return { success: true, blockId, skipped: true }
    await processQueuedRemovals(endedPlanRemovals)

    return await finishSavedBlock({
      userId,
      blockId,
      changedDates,
      intervalsDeleteItems,
      createdExternalIds,
      workoutIdsToStructure
    })
  } catch (dbErr: any) {
    logger.error('[GenerateBlock] DB Transaction Failed', {
      error: dbErr.message,
      stack: dbErr.stack,
      blockId
    })
    throw dbErr
  }
}

/** What was recorded for a session. */
const RECORDINGS = {
  where: { isDuplicate: false },
  select: { durationSec: true, ...WORKOUT_LOAD_SELECT }
} as const

type Recording = WorkoutLoad & { durationSec: number }

/** The open sessions of the athlete on these days. `knownIds` count also once they are done. */
async function findOwnSessions(
  client: Prisma.TransactionClient,
  options: { userId: string; from: Date; to: Date; exceptIds: string[]; knownIds?: string[] }
) {
  const { userId, from, to, exceptIds, knownIds = [] } = options
  if (from > to) return []
  const workouts = await client.plannedWorkout.findMany({
    where: {
      userId,
      managedBy: 'USER',
      date: { gte: from, lte: to },
      id: { notIn: exceptIds },
      completionStatus: { not: 'SKIPPED' }
    },
    orderBy: { date: 'asc' },
    select: {
      id: true,
      externalId: true,
      managedBy: true,
      date: true,
      title: true,
      type: true,
      category: true,
      durationSec: true,
      tss: true,
      completed: true,
      completionStatus: true,
      completedWorkouts: RECORDINGS
    }
  })
  const raceIds = await findRaceIds(
    client,
    userId,
    workouts.map((w) => w.externalId)
  )
  return workouts.filter(
    (w) =>
      isOwnSession(w, raceIds) &&
      (knownIds.includes(w.id) ||
        !(w.completed || w.completionStatus === 'COMPLETED' || w.completedWorkouts.length))
  )
}

/** Those of the generated sessions being adjusted that hold a day of the block. */
async function findAdjustedSessions(
  client: Prisma.TransactionClient,
  { userId, ids }: { userId: string; ids: string[] }
) {
  if (ids.length === 0) return []
  const workouts = await client.plannedWorkout.findMany({
    where: {
      id: { in: ids },
      userId,
      managedBy: { not: 'USER' },
      completionStatus: { notIn: ['COMPLETED', 'SKIPPED'] }
    },
    select: {
      id: true,
      externalId: true,
      managedBy: true,
      date: true,
      title: true,
      type: true,
      category: true,
      durationSec: true,
      tss: true,
      completed: true,
      completionStatus: true,
      completedWorkouts: RECORDINGS
    }
  })
  const raceIds = await findRaceIds(
    client,
    userId,
    workouts.map((w) => w.externalId)
  )
  return workouts.filter((w) => !isPlannedNote(w) && !isAthleteRace(w, raceIds))
}

/** The generated weeks with no load that contradicts the duration and level of its session. */
function withHonestLoads(weeks: GeneratedBlockWeek[], { raiseOnly = false } = {}) {
  return weeks.map((week) => {
    if (!Array.isArray(week?.workouts)) return week
    const workouts = week.workouts.map((workout) => {
      const tssEstimate = agreeingTss({ ...workout, tss: workout.tssEstimate })
      const isLower = (tssEstimate ?? 0) < (workout.tssEstimate ?? 0)
      return raiseOnly && isLower ? workout : { ...workout, tssEstimate }
    })
    return { ...week, workouts }
  })
}

/** What the sessions that stay in a week take of its targets. */
function lockedLoad(
  workouts: Array<{
    date: Date
    type: string | null
    durationSec: number | null
    tss: number | null
    completed: boolean | null
    completionStatus: string | null
    completedWorkouts?: Recording[]
  }>,
  week: { startDate: Date; endDate: Date },
  today: Date
) {
  const firstDay = formatDateUTC(week.startDate)
  const lastDay = formatDateUTC(week.endDate)
  const locked = workouts.filter((w) => {
    const day = formatDateUTC(w.date)
    if (day < firstDay || day > lastDay) return false
    if (w.completedWorkouts?.length) return true
    if (w.type === 'Rest') return false
    if (w.completed || w.completionStatus === 'COMPLETED') return true
    // One that was skipped, or missed on a past day, adds nothing to the week.
    return w.date >= today && w.completionStatus !== 'SKIPPED'
  })
  const loads = locked.map(sessionLoad)
  return {
    lockedMinutes: Math.round(loads.reduce((sum, load) => sum + load.seconds, 0) / 60),
    lockedTss: loads.reduce((sum, load) => sum + load.budgetTss, 0)
  }
}

/** What follows once the workouts of a block are saved. */
async function finishSavedBlock({
  userId,
  blockId,
  changedDates,
  intervalsDeleteItems,
  createdExternalIds,
  workoutIdsToStructure
}: {
  userId: string
  blockId: string
  changedDates: Date[]
  intervalsDeleteItems: SyncQueue[]
  createdExternalIds: string[]
  workoutIdsToStructure: string[]
}) {
  await refreshStoredFuelingPlans(userId, changedDates, 'GenerateBlock')

  // Leave these idempotent DELETE items PENDING until processing completes. A
  // caller crash must leave them available to the shared retry worker; concurrent
  // deletion by that worker is harmless when an already removed event returns 404.
  for (const item of intervalsDeleteItems) {
    try {
      const completed = await processSyncQueueItem(item)
      if (!completed) {
        logger.warn('[GenerateBlock] Intervals replacement deletion did not complete', {
          blockId,
          queueItemId: item.id
        })
      }
    } catch (error) {
      // Generation has committed. Never retry destructive generation because
      // delivery failed, or overwrite a concurrently completed outbox item's status.
      logger.warn('[GenerateBlock] Failed to process Intervals replacement deletion', {
        blockId,
        queueItemId: item.id,
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  // Publish only this generation's new rows, after the entire block is committed.
  // Structure generation is optional and must not gate calendar delivery.
  if (createdExternalIds.length > 0) {
    const createdWorkouts = await prisma.plannedWorkout
      .findMany({
        where: {
          userId,
          externalId: { in: createdExternalIds },
          type: { not: 'Rest' }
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
      .catch((error: unknown) => {
        logger.warn('[GenerateBlock] Failed to read committed workouts for Intervals auto-upload', {
          blockId,
          error: error instanceof Error ? error.message : String(error)
        })
        return []
      })

    for (const workout of createdWorkouts) {
      try {
        await autoUploadPlannedWorkoutToIntervalsIfEnabled(workout)
      } catch (error) {
        // Provider failures normally enter the helper's retry queue. An unexpected
        // upload error must not cause a retry of already committed block generation.
        logger.warn('[GenerateBlock] Failed to auto-upload planned workout to Intervals', {
          blockId,
          workoutId: workout.id,
          error: error instanceof Error ? error.message : String(error)
        })
      }
    }
  }

  const structureFailures: Array<{ workoutId: string; error: string }> = []
  if (workoutIdsToStructure.length > 0) {
    logger.log(
      `[GenerateBlock] Triggering structure generation for ${workoutIdsToStructure.length} workouts`,
      {
        userId,
        blockId
      }
    )
    for (const workoutId of workoutIdsToStructure) {
      const queued = await enqueuePlannedWorkoutStructureGeneration({
        userId,
        plannedWorkoutId: workoutId,
        source: 'block'
      })
      if (queued.status === 'failed') {
        structureFailures.push({ workoutId, error: queued.error })
      }
    }
    if (structureFailures.length > 0) {
      logger.warn('[GenerateBlock] Some structure generation jobs failed to enqueue', {
        blockId,
        failureCount: structureFailures.length,
        structureFailures
      })
    }
  }

  logger.log('[GenerateBlock] Transaction and sub-tasks queued successfully', { blockId })

  return {
    success: true,
    blockId,
    structure_failures: structureFailures.length > 0 ? structureFailures : undefined
  }
}

registerTaskHandler('generate-training-block', runGenerateTrainingBlock)

export const generateTrainingBlockTask = task({
  id: 'generate-training-block',
  queue: userReportsQueue,
  // Up to two AI calls of 240s each, then Intervals.icu requests for every workout of the block.
  maxDuration: 1200,
  run: (
    payload: {
      userId: string
      blockId: string
      anchorWorkoutIds?: string[]
      leftOutWorkoutIds?: string[]
      triggerStructureForWeekNumber?: number
      countsTowardQuota?: boolean
      sharesUnitSince?: string
      /** When the run was asked for, so that a retried attempt finds the unit already taken. */
      requestedAt?: string
    },
    { ctx }
  ) => runGenerateTrainingBlock(payload, { ctx })
})
