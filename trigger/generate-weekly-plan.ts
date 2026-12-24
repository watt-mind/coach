import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import {
  describeMultiDayGoalEvents,
  multiDayGoalEvents,
  multiDayEventGuidance
} from '../server/utils/event-schedule'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { prisma } from '../server/utils/db'
import { resolveNewWorkoutStartTime } from '../server/utils/default-start-time'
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
  getStartOfDayUTC,
  getEndOfDayUTC,
  getStartOfLocalDateUTC,
  getEndOfLocalDateUTC,
  formatDateUTC,
  formatStoredDay,
  calculateAge,
  daysUntilStoredDay
} from '../server/utils/date'
import {
  formatPromptWeight,
  formatPromptHeight,
  formatPromptDistance,
  formatPromptDistanceUnitRule
} from '../server/utils/ai-prompt-format'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'
import { buildWorkoutCleanupQuery } from '../server/utils/plans/cleanup'
import { filterGoalsForContext } from '../server/utils/goal-context'
import { sortGoalsByPriority } from '../server/utils/goal-priority'
import {
  autoUploadPlannedWorkoutToIntervalsIfEnabled,
  removeReplacedPlannedWorkoutsFromIntervals
} from '../server/utils/intervals-sync'
import { isIntervalsEventId } from '../server/utils/intervals'
import { hasPlanEnded } from '../server/utils/plans/ended-plan'
import { normalizeGeneratedWorkoutType } from '../server/utils/plans/workout-type'
import {
  validateGeneratedBlockWeeks,
  clampGeneratedBlockWeeks,
  formatViolationsFeedback,
  type GeneratedBlockWeek,
  type WeekVolumeTarget
} from '../server/utils/plans/block-volume'
import { TSS_PER_HOUR } from '../server/utils/plans/week-targets'

import { registerTaskHandler } from '../server/utils/task-registry'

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
            enum: ['Ride', 'Run', 'Gym', 'Swim', 'Rest']
          },
          timeOfDay: {
            type: 'string',
            enum: ['morning', 'afternoon', 'evening'],
            description: 'Recommended time of day'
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
          'reasoningText'
        ]
      }
    }
  },
  required: ['weekSummary', 'totalTSS', 'days']
}

const instructionCheckSchema = {
  type: 'object',
  properties: {
    violations: {
      type: 'array',
      items: { type: 'string' },
      description: 'One sentence per instruction the plan breaks. Empty when it follows them all.'
    },
    setsLoad: {
      type: 'boolean',
      description:
        'True when the instructions ask for specific sessions, durations, volume or load. False for preferences such as time of day, sport or mood.'
    }
  },
  required: ['violations', 'setsLoad']
}

const INSTRUCTION_CHECK_TIMEOUT_MS = 60_000

/** Compares a generated week with what the athlete asked for. A failed check never fails the plan. */
async function checkAthleteInstructions(params: {
  userId: string
  userInstructions?: string
  calendar: string
  days: any[]
}): Promise<{ violations: string[]; setsLoad: boolean }> {
  const passed = { violations: [], setsLoad: false }
  if (!params.userInstructions?.trim() || params.days.length === 0) return passed

  const days = params.days
    .map((d) =>
      d.workoutType === 'Rest'
        ? `- ${d.date}: Rest`
        : `- ${d.date}: ${d.workoutType}, ${d.durationMinutes} min, ${d.timeOfDay || 'any time'}, intensity ${d.intensity || 'not set'}, "${d.title}"`
    )
    .join('\n')

  try {
    const result = await generateStructuredAnalysis<{ violations?: unknown; setsLoad?: unknown }>(
      `Check whether this training week follows the athlete's instructions. Compare dates, weekdays, sports, durations and intensity exactly. Report only clear violations, and ignore instructions that this data cannot show.

ATHLETE INSTRUCTIONS:
"${params.userInstructions}"

CALENDAR:
${params.calendar}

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
    return {
      violations: Array.isArray(result?.violations)
        ? result.violations.filter((v): v is string => typeof v === 'string' && !!v.trim())
        : [],
      setsLoad: result?.setsLoad === true
    }
  } catch (error) {
    logger.warn('Could not check the generated week against the instructions', { error })
    return passed
  }
}

const PLAN_ENDED_RESULT = { success: false, skipped: true, reason: 'PLAN_ENDED' }

export async function runGenerateWeeklyPlan(payload: {
  userId: string
  startDate?: Date | string
  daysToPlan?: number
  userInstructions?: string
  trainingWeekId?: string
  anchorWorkoutIds?: string[]
  /** First YYYY-MM-DD that may receive a new workout. */
  planFromDate?: string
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
    userInstructions,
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

  // Parse startDate. If string, treat as local day. If Date, treat as... well, Date.
  // Assuming input is the start of the week user wants to plan for.
  // If startDate is 2026-01-08 (Thursday), we might want to align to Monday or start from there.
  // The original code adjusted to Monday. Let's keep that logic but using timezone helpers.
  // Redis/BullMQ JSON payloads revive Dates as ISO strings; missing values default to today.
  const parsedStartDate = payload.startDate ? new Date(payload.startDate) : null
  const inputDate =
    parsedStartDate && !Number.isNaN(parsedStartDate.getTime())
      ? parsedStartDate
      : getUserLocalDate(timezone)
  // Find the start of that day in UTC for the user's timezone
  const startOfDayUTC = getStartOfDayUTC(timezone, inputDate)

  // Calculate week boundaries (Monday aligned)
  // We convert to zoned time to get the day of week in local time
  // But since we have helper functions, maybe we can simplify.
  // Let's stick to the existing logic but ensure boundaries are UTC.

  // Original logic:
  // const day = weekStart.getDay();
  // const diff = weekStart.getDate() - day + (day === 0 ? -6 : 1);

  // We need to do this adjustment in "Local Time" domain, then convert back to UTC.
  // Or just use the inputDate if it's already aligned?
  // Let's assume inputDate IS the start date requested.
  // But the code says "Adjust to Monday".

  // Safe approach: Use the existing logic but on the Date object derived from timezone.
  // Actually, getStartOfDayUTC gives us a UTC timestamp that represents 00:00 Local.
  // So `weekStart` (UTC) = 00:00 Local.

  const weekStart = new Date(startOfDayUTC)
  // Adjust to Monday relative to the DATE value (which is shifted in UTC)
  // Wait, if I'm in UTC+9, 00:00 Local is 15:00 Prev Day UTC.
  // `weekStart.getDay()` will return the day of week in LOCAL time? No, in browser/server local.
  // Server is UTC. So `weekStart.getDay()` returns day in UTC.
  // 15:00 Prev Day is likely the day before.
  // This logic is tricky.

  // Better approach: Use formatted string to get local day of week.
  const localDateStr = formatUserDate(weekStart, timezone, 'yyyy-MM-dd')
  const [y, m, d] = localDateStr.split('-').map(Number)
  if (y === undefined || m === undefined || d === undefined) {
    throw new Error(`Invalid local date: ${localDateStr}`)
  }
  const localDateObj = new Date(Date.UTC(y, m - 1, d)) // UTC midnight for calculation
  const day = localDateObj.getUTCDay()
  const diff = localDateObj.getUTCDate() - day + (day === 0 ? -6 : 1)
  localDateObj.setUTCDate(diff)

  // Now convert that back to UTC start of day
  // Since localDateObj is already UTC-aligned to the date we want, and getStartOfDayUTC expects a date object...
  // Actually getStartOfDayUTC takes "any time in that day".
  // localDateObj is UTC midnight. If we pass it to getStartOfDayUTC(timezone), it interprets 00:00 UTC as the time.
  // This is WRONG if we just want "The Start of This Calendar Date".
  // We already have the calendar date in `localDateStr` logic.
  // `alignedWeekStart` should be the UTC timestamp for 00:00 User Time on that date.
  let alignedWeekStart = getStartOfDayUTC(timezone, localDateObj)
  // Wait, getStartOfDayUTC(timezone, 2026-01-12T00:00:00Z)
  // If user is UTC+9. 00:00 UTC is 09:00 User Time.
  // Start of day is 00:00 User Time (15:00 prev day UTC).
  // So getStartOfDayUTC is correct.

  let effectiveDaysToPlan = daysToPlan
  const alignedWeekEnd = new Date(alignedWeekStart)
  alignedWeekEnd.setUTCDate(alignedWeekEnd.getUTCDate() + (effectiveDaysToPlan - 1))
  // Set to end of day in local time -> UTC
  let alignedWeekEndUTC = getEndOfDayUTC(timezone, alignedWeekEnd)

  let hasPersistedWeek = false
  if (trainingWeekId) {
    const trainingWeek = await prisma.trainingWeek.findUnique({
      where: { id: trainingWeekId }
    })
    if (trainingWeek) {
      hasPersistedWeek = true
      alignedWeekStart = getStartOfLocalDateUTC(
        timezone,
        trainingWeek.startDate.toISOString().slice(0, 10)
      )
      alignedWeekEndUTC = getEndOfLocalDateUTC(
        timezone,
        trainingWeek.endDate.toISOString().slice(0, 10)
      )
      // Stored boundaries are UTC-midnight calendar dates, not timezone instants.
      effectiveDaysToPlan =
        Math.round((trainingWeek.endDate.getTime() - trainingWeek.startDate.getTime()) / 86400000) +
        1
    } else {
      logger.warn('The planned week no longer exists, skipping generation', { trainingWeekId })
      return PLAN_ENDED_RESULT
    }
  }

  // PlannedWorkout.date and TrainingWeek boundaries use UTC calendar dates.
  // Keep standalone generation's existing timestamp behavior unchanged.
  const calendarStart = new Date(`${formatUserDate(alignedWeekStart, timezone)}T00:00:00Z`)
  const calendarEnd = new Date(`${formatUserDate(alignedWeekEndUTC, timezone)}T00:00:00Z`)
  const workoutRangeStart = hasPersistedWeek ? calendarStart : alignedWeekStart
  const workoutRangeEnd = hasPersistedWeek ? calendarEnd : alignedWeekEndUTC

  logger.log('Week boundaries calculated (Timezone Aware)', {
    timezone,
    weekStart: alignedWeekStart.toISOString(),
    weekEnd: alignedWeekEndUTC.toISOString(),
    localStart: formatUserDate(alignedWeekStart, timezone),
    localEnd: formatUserDate(alignedWeekEndUTC, timezone),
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
      startDate: getStartOfDaysAgoUTC(timezone, 14), // Last 14 days relative to today
      endDate: alignedWeekStart, // Up to the start of the plan
      limit: 10,
      orderBy: { date: 'desc' },
      includeDuplicates: false
    }),
    wellnessRepository.getForUser(userId, {
      startDate: getStartOfDaysAgoUTC(timezone, 7), // Last 7 days
      endDate: alignedWeekStart,
      limit: 7,
      orderBy: { date: 'desc' }
    }),
    prisma.weeklyTrainingPlan.findFirst({
      where: {
        userId,
        weekStartDate: alignedWeekStart
      }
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
        events: multiDayGoalEvents(userId)
      }
    }),

    // Existing planned workouts for this week (by Date OR by TrainingWeek ID)
    prisma.plannedWorkout.findMany({
      where: {
        userId,
        OR: [
          {
            date: {
              gte: workoutRangeStart,
              lte: workoutRangeEnd
            }
          },
          ...(trainingWeekId ? [{ trainingWeekId }] : [])
        ]
      },
      orderBy: { date: 'asc' },
      select: {
        id: true,
        date: true,
        title: true,
        description: true,
        type: true,
        durationSec: true,
        distanceMeters: true,
        tss: true,
        targetArea: true,
        completed: true
      }
    }),

    // Sport Specific Settings
    sportSettingsRepository.getByUserId(userId)
  ])

  if (!user) {
    throw new Error('User not found')
  }

  const activeGoals = filterGoalsForContext(
    sortGoalsByPriority(rawActiveGoals),
    timezone,
    alignedWeekStart
  )

  // Calculate Age
  const userAge = calculateAge(user?.dob)

  // Split into Anchors and Context
  // A completed workout is never replaced, so its day gets nothing new. Other workouts of that day
  // stay as well, because nothing would take their place.
  const completedDays = new Set(
    existingPlannedWorkouts.filter((w) => w.completed).map((w) => formatDateUTC(w.date))
  )
  const isAnchored = (w: { id: string; date: Date }) =>
    completedDays.has(formatDateUTC(w.date)) || !!anchorWorkoutIds?.includes(w.id)
  const anchoredWorkouts = existingPlannedWorkouts.filter(isAnchored)
  const contextWorkouts = existingPlannedWorkouts.filter((w) => !isAnchored(w))

  logger.log('Workouts classified', {
    anchored: anchoredWorkouts.length,
    context: contextWorkouts.length
  })

  logger.log('Existing workouts fetched details', {
    count: existingPlannedWorkouts.length,
    workouts: existingPlannedWorkouts.map((w) => ({
      date: w.date.toISOString(),
      title: w.title,
      id: w.id
    }))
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

  // Calculate recent training load
  const recentTSS = recentWorkouts.reduce((sum, w) => sum + (w.tss || 0), 0)
  const avgRecovery =
    recentWellness.length > 0
      ? recentWellness.reduce((sum, w) => sum + (w.recoveryScore || 50), 0) / recentWellness.length
      : 50

  // Generate training context for load management
  const thirtyDaysAgo = getStartOfDaysAgoUTC(timezone, 30)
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

  // Determine current training phase if a goal exists
  let phaseInstruction = ''
  const primaryGoal =
    activeGoals.find((g) => g.type === 'EVENT' && g.priority === 'HIGH') || activeGoals[0]

  // Fetch full Plan context if available (via trainingWeekId)
  let planContext = ''
  let weekVolumeTargetMinutes: number | null = null
  let weekTssTarget: number | null = null
  if (trainingWeekId) {
    const fullContext = await prisma.trainingWeek.findUnique({
      where: { id: trainingWeekId },
      include: {
        block: {
          include: {
            plan: {
              include: { goal: true }
            }
          }
        }
      }
    })

    if (fullContext && hasPlanEnded(fullContext.block.plan.status)) {
      logger.log('The plan of this week has ended, skipping generation', { trainingWeekId })
      return PLAN_ENDED_RESULT
    }

    if (fullContext) {
      weekVolumeTargetMinutes = fullContext.volumeTargetMinutes || null
      weekTssTarget = fullContext.tssTarget || null
      planContext = `
CONTEXT FROM MASTER PLAN:
- Plan Name: ${fullContext.block.plan.name || fullContext.block.plan.goal?.title || 'Custom Plan'}
- Current Block: "${fullContext.block.name}" (${fullContext.block.type} Phase)
- Block Focus: ${fullContext.block.primaryFocus}
- Current Week: Week ${fullContext.weekNumber} of ${fullContext.block.durationWeeks} in this block.
- Week Focus: ${fullContext.focus || 'Standard Progression'}
- Target Weekly Volume: ${Math.round(fullContext.volumeTargetMinutes / 60)} hours
- Target Weekly TSS: ${weekTssTarget ?? 'not set'}
`
      if (fullContext.block.plan.customInstructions) {
        planContext += `- Athlete's instructions for the whole plan: ${fullContext.block.plan.customInstructions}\n`
      }
      // Override phase instruction with strict block context
      phaseInstruction = `\nCURRENT PHASE: ${fullContext.block.type}. Focus strictly on ${fullContext.block.primaryFocus}. This is Week ${fullContext.weekNumber} of the block.`
    }
  }

  if (!phaseInstruction && primaryGoal) {
    const today = new Date()
    const goalDate = primaryGoal.eventDate || primaryGoal.targetDate

    if (goalDate) {
      const weeksToGoal = Math.ceil(daysUntilStoredDay(new Date(goalDate), timezone) / 7)

      // Extract phase preference from aiContext if available
      let preferredPhase = ''
      if (primaryGoal.aiContext?.includes('Phase Preference:')) {
        preferredPhase =
          primaryGoal.aiContext.split('Phase Preference:')[1]?.split('.')[0]?.trim() ?? ''
      }

      if (preferredPhase) {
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

  // Calculate current and target TSS values
  const currentWeeklyTSS = trainingContext.loadTrend.weeklyTSSAvg
  const targetMinTSS = Math.round(currentWeeklyTSS * 1.05) // 5% increase
  const targetMaxTSS = Math.round(currentWeeklyTSS * 1.1) // 10% increase
  // The plan week decides when there is one: a second range from recent load would contradict it.
  let tssTargetText = 'no recent load on record, so start conservatively'
  if (weekTssTarget) tssTargetText = `about ${weekTssTarget}, as set by the master plan`
  else if (targetMaxTSS > 0) tssTargetText = `${targetMinTSS} - ${targetMaxTSS}`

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
    athleteContext = `
USER BASIC INFO:
- Age: ${userAge || 'Unknown'}
- Sex: ${user?.sex || 'Unknown'}
- Height: ${formatPromptHeight(user?.height, user?.heightUnits)}
- Global FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(user?.weight, user?.weightUnits)}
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
    const daysToTarget = g.targetDate ? daysUntilStoredDay(new Date(g.targetDate), timezone) : null
    const daysToEvent = g.eventDate ? daysUntilStoredDay(new Date(g.eventDate), timezone) : null

    let goalInfo = `- [${g.priority}] ${g.title} (${g.type})`
    if (g.description) goalInfo += `\n  ${g.description}`
    if (g.metric && g.targetValue) {
      goalInfo += `\n  Target: ${g.metric} = ${g.targetValue}`
      if (g.currentValue) goalInfo += ` (Current: ${g.currentValue})`
    }
    if (daysToTarget !== null) goalInfo += `\n  Timeline: ${daysToTarget} days remaining`
    if (daysToEvent !== null)
      goalInfo += `\n  Event: ${g.eventType || 'race'} on ${formatStoredDay(g.eventDate!, timezone)} (${daysToEvent} days)`
    goalInfo += describeMultiDayGoalEvents(g, '\n  ')
    if (g.aiContext) goalInfo += `\n  Context: ${g.aiContext}`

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

USER INSTRUCTIONS (HIGHEST PRIORITY):
${userInstructions ? `"${userInstructions}"\n\nFollow these instructions above everything else. They override standard progression and availability constraints.` : 'No special instructions.'}

LOCKED/ANCHOR WORKOUTS (DO NOT CHANGE OR REPLACE):
${
  anchoredWorkouts.length > 0
    ? anchoredWorkouts
        .map(
          (w) =>
            `- ${formatDateUTC(w.date)}: ${w.title} (${w.type}, ${Math.round((w.durationSec || 0) / 60)}min, ${w.tss ? `${Math.round(w.tss)} TSS` : 'TSS unknown'}) - KEEP THIS.`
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

RECENT TRAINING (Last 14 days):
${
  recentWorkouts
    .slice(0, 3)
    .map(
      (w) =>
        `${formatUserDate(w.date, timezone)}: ${w.title} (TSS: ${w.tss || 'N/A'}, ${Math.round(w.durationSec / 60)}min)`
    )
    .join(', ') || 'No recent workouts'
}

RECENT RECOVERY (Last 7 days):
- Average recovery score: ${avgRecovery.toFixed(0)}%
- Latest HRV (rMSSD): ${recentWellness[0]?.hrv || 'N/A'} ms
- Latest resting HR: ${recentWellness[0]?.restingHr || 'N/A'} bpm

PLANNING PERIOD:
- Start: ${formatUserDate(alignedWeekStart, timezone)} (YYYY-MM-DD)
- End: ${formatUserDate(alignedWeekEndUTC, timezone)} (YYYY-MM-DD)
- Days to plan: ${effectiveDaysToPlan}
- Calendar (use it to match weekday names to dates):
${calendar}

INSTRUCTIONS:
1. **PRIORITIZE USER INSTRUCTIONS**: If the user asks for specific changes (e.g., "no rides this week"), STRICTLY follow them, even if it contradicts standard training principles.
2. **RESPECT LOCKED WORKOUTS**: You MUST include the "LOCKED/ANCHOR WORKOUTS" in your plan on their specific days. Do not add other workouts on those days. Account for their TSS in the weekly total.
3. **RESPECT AVAILABILITY**: Do not schedule workouts on days marked as "rest day" or conflicting with time slots unless the User Instructions explicitly override this.
4. **WORKOUT TYPES**:
   - USE ONLY: Ride, Run, Gym, Swim, Rest.
   - **DO NOT USE**: "Workout", "Active Recovery", or other generic types. Map recovery sessions to a light "Ride" or "Run" or "Rest".
   - "Gym" means strength training.
5. **PROGRESSION**:
   - If User Instructions are absent/minimal, aim for progressive overload based on the current phase.
   - Weekly TSS target: ${tssTargetText} (unless overridden by instructions). The targetTSS of all days, kept workouts included, must add up to it.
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
    activeGoals.some((g) => g.eventType === 'Social Ride') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('social ride'))
      ? '\n11. **Social Ride**: Prioritize "Mental Freshness" and "Aerobic Base" over "Intensity". These should be low-intensity, community-focused rides.'
      : ''
  }${
    activeGoals.some((g) => g.eventType === 'Cyclotour') ||
    existingPlannedWorkouts.some(
      (w) =>
        w.title?.toLowerCase().includes('cyclotour') || w.title?.toLowerCase().includes('toertocht')
    )
      ? '\n12. **Cyclotour (Toertocht)**: Treat these as "Priority B or C" events. They require a mini-taper (2-3 days of reduced volume/intensity leading up to the event) and a focused fueling plan due to their long duration, even if they aren\'t competitive races.'
      : ''
  }${
    activeGoals.some((g) => g.eventType === 'Criterium') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('criterium'))
      ? '\n13. **Criterium**: Prioritize anaerobic capacity, high-intensity intervals (VO2 Max), and repeated sprint efforts. Focus on repeatability.'
      : ''
  }${
    activeGoals.some((g) => g.eventType === 'Time Trial') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('time trial'))
      ? '\n14. **Time Trial**: Focus on sustained threshold power (FTP), steady-state intervals, and pacing discipline.'
      : ''
  }${
    activeGoals.some((g) => g.eventType === 'Road Race') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('road race'))
      ? '\n15. **Road Race**: Emphasize aerobic volume, sweet spot endurance, and the ability to handle repeatable surges.'
      : ''
  }${
    activeGoals.some((g) => g.eventType === 'Gran Fondo') ||
    existingPlannedWorkouts.some((w) => w.title?.toLowerCase().includes('gran fondo'))
      ? '\n16. **Gran Fondo**: Prioritize muscular endurance (low cadence work), long climbs, and overall aerobic durability.'
      : ''
  }

Create a structured, progressive plan for the next ${effectiveDaysToPlan} days.
Maintain your **${aiSettings.aiPersona}** persona throughout the plan's reasoning and descriptions.`

  logger.log(`Generating plan with Gemini (${aiSettings.aiModelPreference})`)

  // Log prompt instructions for debugging
  const instructionStart = prompt.indexOf('INSTRUCTIONS:')
  logger.log('Prompt Instructions sent to AI', {
    instructions:
      instructionStart > -1
        ? prompt.substring(instructionStart)
        : 'Instructions not found in prompt',
    userInstructions: userInstructions || 'None'
  })

  // A run takes one unit of the allowance, so a corrective retry is not counted.
  const generatePlan = (promptText: string, counted = true) =>
    generateStructuredAnalysis(promptText, weeklyPlanSchema, aiSettings.aiModelPreference, {
      userId,
      operation: 'weekly_plan_generation',
      entityType: 'WeeklyTrainingPlan',
      // Lets the activation of a draft see that its preview was generated.
      entityId: trainingWeekId,
      counted
    })

  let plan = await generatePlan(prompt)

  // Validate the generated week against the plan week's volume budget (when linked)
  // and duration sanity bounds. One corrective retry, then deterministic clamping,
  // mirroring generate-training-block. (CW-319)
  const daysToBlockWeek = (days: any[]): GeneratedBlockWeek => ({
    weekNumber: 1,
    workouts: days.map((d: any) => ({
      dayOfWeek: d.dayOfWeek ?? 0,
      title: d.title,
      type: d.workoutType,
      durationMinutes: d.durationMinutes,
      tssEstimate: d.targetTSS
    }))
  })
  // Older volume changes left the stored TSS target behind. The limit is never below what the week's
  // volume usually brings, so that such a target can't shrink a correct week.
  const usualTss = Math.round(((weekVolumeTargetMinutes || 0) / 60) * TSS_PER_HOUR)
  const weekTargets: WeekVolumeTarget[] = [
    {
      weekNumber: 1,
      volumeTargetMinutes: weekVolumeTargetMinutes,
      tssTarget: weekTssTarget && Math.max(weekTssTarget, usualTss)
    }
  ]

  let planDays: any[] = Array.isArray((plan as any)?.days) ? (plan as any).days : []
  // With planFromDate the instructions come from the app, which wants the budget kept.
  const instructionCheck = await checkAthleteInstructions({
    userId,
    userInstructions: planFromDate ? undefined : userInstructions,
    calendar,
    days: planDays
  })
  // An athlete who asks for certain sessions or a certain load decides over the week's budget.
  if (instructionCheck.setsLoad) {
    weekTargets[0]!.volumeTargetMinutes = null
    weekTargets[0]!.tssTarget = null
  }

  let volumeViolations = validateGeneratedBlockWeeks([daysToBlockWeek(planDays)], weekTargets)
  if (volumeViolations.length > 0 || instructionCheck.violations.length > 0) {
    logger.warn('Generated week breaks its budget or the instructions, retrying with feedback', {
      violations: volumeViolations.map((v) => v.message),
      instructionViolations: instructionCheck.violations
    })

    const feedback = [
      volumeViolations.length > 0 ? formatViolationsFeedback(volumeViolations) : '',
      instructionCheck.violations.length > 0
        ? `YOUR PREVIOUS RESPONSE DID NOT FOLLOW THE USER INSTRUCTIONS:\n${instructionCheck.violations.map((v) => `- ${v}`).join('\n')}\n\nRegenerate the FULL week and follow every user instruction exactly.`
        : ''
    ].filter(Boolean)
    // The first plan is usable, so a failed retry must not cost the athlete the whole run.
    const retryPlan = await generatePlan([prompt, ...feedback].join('\n\n'), false).catch(
      (error) => {
        logger.warn('Corrective retry failed, keeping the first plan', { error })
        return null
      }
    )
    if (Array.isArray((retryPlan as any)?.days) && (retryPlan as any).days.length > 0) {
      plan = retryPlan
      planDays = (plan as any).days
      volumeViolations = validateGeneratedBlockWeeks([daysToBlockWeek(planDays)], weekTargets)
    }

    if (volumeViolations.length > 0) {
      const { weeks: clampedWeeks, adjustments } = clampGeneratedBlockWeeks(
        [daysToBlockWeek(planDays)],
        weekTargets
      )
      const clampedWorkouts = clampedWeeks[0]?.workouts || []
      planDays.forEach((d: any, i: number) => {
        const clamped = clampedWorkouts[i]
        if (!clamped) return
        d.durationMinutes = clamped.durationMinutes
        if (typeof clamped.tssEstimate === 'number') d.targetTSS = clamped.tssEstimate
      })
      logger.warn('Retry still over budget - clamped generated week deterministically', {
        adjustments
      })
    }
  }

  // The total the model states can differ from its own days.
  if (planDays.some((d: any) => typeof d.targetTSS === 'number')) {
    ;(plan as any).totalTSS = planDays.reduce((sum: number, d: any) => sum + (d.targetTSS || 0), 0)
  }

  logger.log('Plan generated from AI', {
    daysPlanned: (plan as any).days?.length,
    days: (plan as any).days?.map((d: any) => ({ date: d.date, type: d.workoutType })),
    totalTSS: (plan as any).totalTSS
  })

  // Save or update the plan
  const planData = {
    userId,
    weekStartDate: alignedWeekStart,
    weekEndDate: alignedWeekEndUTC,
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
  const daysArray = Array.isArray((plan as any)?.days) ? (plan as any).days : []
  const workoutsToCreate = daysArray
    // Filter out any days that match an anchored workout date to avoid duplicates if AI ignored instruction
    .filter((d: any) => {
      if (planFromDate && d.date < planFromDate) return false
      if (!anchoredWorkouts.length) return true

      // Check if this generated workout conflicts with an anchor
      // d.date is YYYY-MM-DD local string
      // We need to check if any anchor has this same local date
      const generatedDateStr = d.date

      const hasAnchor = anchoredWorkouts.some((anchor) => {
        const anchorDateStr = formatDateUTC(anchor.date)
        return anchorDateStr === generatedDateStr
      })

      if (hasAnchor) {
        logger.log('Skipping generated workout because date is anchored', { date: d.date })
        return false
      }
      return true
    })
    .map((d: any) => {
      // Parse date strictly from the AI response
      // AI returns 'YYYY-MM-DD' which represents the user's local date.
      // We need to convert this to the UTC timestamp that represents the start of that day in the user's timezone.

      const rawDate = d.date
      const [y, m, day] = rawDate.split('-').map(Number)
      // Create a UTC Date directly to represent the calendar day.
      // This prevents timezone shifting (e.g. Jan 15 becoming Jan 14 in US timezones).
      const workoutDate = new Date(Date.UTC(y, m - 1, day))

      logger.log('Processing generated workout day', {
        rawDate: d.date,
        parsedDate: workoutDate.toISOString(),
        isValid: !isNaN(workoutDate.getTime()),
        title: d.title,
        timezone
      })

      // Ensure the date is valid
      if (isNaN(workoutDate.getTime())) {
        logger.error('Invalid date in generated plan', { date: d.date })
        return null
      }

      // Persisted weeks use exact calendar bounds; standalone generation retains
      // its existing timestamp buffer.
      const buffer = 12 * 60 * 60 * 1000
      if (
        hasPersistedWeek
          ? workoutDate < calendarStart || workoutDate > calendarEnd
          : workoutDate.getTime() < alignedWeekStart.getTime() - buffer ||
            workoutDate.getTime() > alignedWeekEndUTC.getTime() + buffer
      ) {
        logger.error('Generated date out of range', {
          date: d.date,
          parsed: workoutDate.toISOString(),
          weekStart: alignedWeekStart.toISOString(),
          weekEnd: alignedWeekEndUTC.toISOString()
        })
        // Skipping is safer to avoid pollution
        return null
      }

      return {
        userId,
        date: workoutDate, // Stored as UTC start of day for user
        startTime: resolveNewWorkoutStartTime(
          null,
          normalizeGeneratedWorkoutType(d.workoutType),
          user?.defaultWorkoutStartTime
        ),
        title: d.title,
        description: d.description + (d.reasoningText ? `\n\nReasoning: ${d.reasoningText}` : ''),
        // "Rest" is preserved, "Gym" becomes "WeightTraining"; everything else passes through.
        type: normalizeGeneratedWorkoutType(d.workoutType),
        durationSec: (d.durationMinutes || 0) * 60,
        distanceMeters: d.distanceMeters,
        tss: d.targetTSS,
        targetArea: d.targetArea,
        workIntensity:
          d.intensity === 'recovery'
            ? 0.5
            : d.intensity === 'easy'
              ? 0.6
              : d.intensity === 'moderate'
                ? 0.75
                : d.intensity === 'hard'
                  ? 0.9
                  : 1.0,
        category: 'WORKOUT',
        externalId: `ai_gen_${userId}_${d.date}_${Date.now()}_${Math.random().toString(36).substring(7)}`, // Generate unique external ID
        syncStatus: 'LOCAL_ONLY', // Mark as local initially
        trainingWeekId: undefined, // We'll link this if we have a TrainingWeek record
        managedBy: 'COACH_WATTS'
      }
    })
    .filter(Boolean) // Remove nulls

  logger.log('Workouts prepared for creation', {
    count: workoutsToCreate.length,
    data: workoutsToCreate
  })

  // Determine the TrainingWeek ID to link to
  let targetTrainingWeekId: string | undefined = trainingWeekId
  let targetTrainingWeekRange:
    | {
        start: Date
        end: Date
      }
    | undefined

  // If explicitly passed, verify it exists and use it
  if (targetTrainingWeekId) {
    const verifiedWeek = await prisma.trainingWeek.findUnique({
      where: { id: targetTrainingWeekId }
    })
    if (!verifiedWeek) {
      logger.warn('Explicitly passed trainingWeekId not found in DB', { trainingWeekId })
      targetTrainingWeekId = undefined // Fallback to search logic
    } else {
      targetTrainingWeekRange = {
        start: getStartOfLocalDateUTC(timezone, verifiedWeek.startDate.toISOString().slice(0, 10)),
        end: getEndOfLocalDateUTC(timezone, verifiedWeek.endDate.toISOString().slice(0, 10))
      }
      logger.log('Using explicitly passed TrainingWeek ID', { trainingWeekId })
    }
  }

  // If not found or not passed, search for it
  if (!targetTrainingWeekId) {
    // Find the TrainingWeek ID to link these workouts to, if possible
    const trainingWeek = await prisma.trainingWeek.findFirst({
      where: {
        block: {
          plan: {
            userId: userId,
            status: 'ACTIVE'
          }
        },
        startDate: {
          lte: calendarStart
        },
        endDate: {
          gte: calendarEnd
        }
      }
    })
    if (trainingWeek) {
      targetTrainingWeekId = trainingWeek.id
      targetTrainingWeekRange = {
        start: getStartOfLocalDateUTC(timezone, trainingWeek.startDate.toISOString().slice(0, 10)),
        end: getEndOfLocalDateUTC(timezone, trainingWeek.endDate.toISOString().slice(0, 10))
      }
    }
  }

  if (hasPersistedWeek && !targetTrainingWeekId) {
    logger.warn('The planned week was deleted during generation, skipping persistence', {
      trainingWeekId
    })
    return PLAN_ENDED_RESULT
  }

  if (workoutsToCreate.length === 0) {
    logger.warn('No workouts to create found in plan - keeping existing workouts')
    return { success: false, reason: 'NO_WORKOUTS_GENERATED' }
  }

  let linkAnchors = false
  if (
    targetTrainingWeekId &&
    targetTrainingWeekRange &&
    alignedWeekStart >= targetTrainingWeekRange.start &&
    alignedWeekEndUTC <= targetTrainingWeekRange.end
  ) {
    logger.log('Linking generated workouts to TrainingWeek', {
      trainingWeekId: targetTrainingWeekId
    })
    workoutsToCreate.forEach((w: any) => {
      if (w) (w as any).trainingWeekId = targetTrainingWeekId
    })

    // Link Anchored Workouts to this week as well
    linkAnchors = anchoredWorkouts.some((w) => anchorWorkoutIds?.includes(w.id))
  } else {
    logger.warn('TrainingWeek range mismatch or missing - leaving generated workouts unlinked', {
      weekStart: alignedWeekStart.toISOString(),
      weekEnd: alignedWeekEndUTC.toISOString(),
      trainingWeekId: targetTrainingWeekId || null
    })
  }

  const scope = buildWorkoutCleanupQuery({
    userId,
    startDate: workoutRangeStart,
    endDate: workoutRangeEnd,
    trainingWeekId,
    anchorWorkoutIds: [
      ...new Set([...(anchorWorkoutIds || []), ...anchoredWorkouts.map((w) => w.id)])
    ]
  })

  // Replace the old schedule, the new one and its plan record together, or not at all.
  const saved = await prisma.$transaction(async (tx) => {
    // Runs for the same athlete take turns here, so that a later one replaces the earlier
    // schedule instead of adding to it. NO KEY leaves inserts that reference the user free.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`

    // The lock makes a plan that is being ended right now wait for this save, or the reverse.
    if (targetTrainingWeekId) {
      const [plan] = await tx.$queryRaw<Array<{ status: string }>>`
        SELECT plan."status" FROM "TrainingPlan" plan
        JOIN "TrainingBlock" block ON block."trainingPlanId" = plan."id"
        JOIN "TrainingWeek" week ON week."blockId" = block."id"
        WHERE week."id" = ${targetTrainingWeekId} FOR SHARE OF plan`
      if (!plan || hasPlanEnded(plan.status)) return null
    }

    // Read again: the plan may have been deleted, or created by another run, in the meantime.
    const existingPlan = await tx.weeklyTrainingPlan.findFirst({
      where: { userId, weekStartDate: alignedWeekStart },
      select: { id: true }
    })
    const savedPlan = existingPlan
      ? await tx.weeklyTrainingPlan.update({
          where: { id: existingPlan.id },
          data: { ...planData, updatedAt: new Date() }
        })
      : await tx.weeklyTrainingPlan.create({ data: planData })

    // Unlink User-Managed Workouts (preserve them)
    await tx.plannedWorkout.updateMany({
      where: { ...scope, managedBy: 'USER' },
      data: { trainingWeekId: null }
    })
    // Remember our own workouts, to remove their published copies afterwards.
    const candidates = await tx.plannedWorkout.findMany({
      where: { ...scope, managedBy: 'COACH_WATTS' },
      select: {
        id: true,
        externalId: true,
        publishTargets: { where: { provider: 'intervals' }, select: { externalId: true } }
      }
    })
    const deleted = await tx.plannedWorkout.deleteMany({
      where: { ...scope, managedBy: { not: 'USER' } }
    })
    // A workout the athlete took over in the meantime survives the delete.
    const survivors = candidates.length
      ? await tx.plannedWorkout.findMany({
          where: { id: { in: candidates.map((w) => w.id) } },
          select: { id: true }
        })
      : []
    // A publish can record the event only on its target, which the delete cascades away.
    const replaced = candidates
      .filter((w) => !survivors.some((s) => s.id === w.id))
      .map((w) => {
        const published = w.publishTargets?.[0]?.externalId ?? null
        return {
          id: w.id,
          externalId: isIntervalsEventId(published) ? published! : w.externalId
        }
      })
    if (linkAnchors) {
      await tx.plannedWorkout.updateMany({
        where: { id: { in: anchorWorkoutIds }, userId },
        data: { trainingWeekId: targetTrainingWeekId }
      })
    }
    // Use createMany but we need to match the type exactly.
    const created = await tx.plannedWorkout.createMany({ data: workoutsToCreate as any })
    return { savedPlan, replaced, deleted, created }
  })
  if (!saved) {
    logger.warn('The plan ended during generation, skipping persistence', {
      trainingWeekId: targetTrainingWeekId
    })
    return PLAN_ENDED_RESULT
  }
  const { savedPlan, replaced, deleted, created } = saved
  logger.log('Replaced planned workouts', {
    deleted: deleted.count,
    created: created.count,
    preservedAnchors: anchorWorkoutIds?.length || 0
  })

  await removeReplacedPlannedWorkoutsFromIntervals(userId, replaced)

  const createdExternalIds = workoutsToCreate.map((w: any) => w?.externalId).filter(Boolean)
  if (createdExternalIds.length > 0) {
    const createdWorkouts = await prisma.plannedWorkout.findMany({
      where: {
        userId,
        externalId: { in: createdExternalIds }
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

  logger.log('Plan saved', { planId: savedPlan.id })

  return {
    success: true,
    planId: savedPlan.id,
    userId,
    weekStart: alignedWeekStart.toISOString(),
    weekEnd: alignedWeekEndUTC.toISOString(),
    daysPlanned: effectiveDaysToPlan,
    totalTSS: savedPlan.totalTSS,
    workoutCount: savedPlan.workoutCount
  }
}

registerTaskHandler('generate-weekly-plan', runGenerateWeeklyPlan)

export const generateWeeklyPlanTask = task({
  id: 'generate-weekly-plan',
  // Up to two AI calls of 240s each, then one Intervals.icu upload per workout.
  maxDuration: 900,
  queue: userBackgroundQueue,
  run: async (payload: {
    userId: string
    startDate: Date
    daysToPlan: number
    userInstructions?: string
    trainingWeekId?: string
    anchorWorkoutIds?: string[]
    planFromDate?: string
  }) => {
    return runGenerateWeeklyPlan(payload)
  }
})
