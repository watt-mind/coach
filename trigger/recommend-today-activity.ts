import { recordedSleepHours } from '../server/utils/wellness-edits'
import { readCurrentPlan } from '../server/utils/plans/live-week'
import { describePlanOfDay } from '../server/utils/plans/plan-of-day'
import { isRestWeek } from '../shared/rest-week'
import {
  dailyRecommendationCopy,
  dailyRecommendationLocale
} from '../server/utils/daily-recommendation-i18n'
import { HEALTH_SAFETY_RULES } from '../server/utils/coach-safety'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis, buildWorkoutSummary } from '../server/utils/gemini'
import {
  describeEventDates,
  describeRacePriority,
  multiDayEventGuidance,
  notEndedEventWhere
} from '../server/utils/event-schedule'
import { eventDayCount } from '../shared/event-dates'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { attachZoneTimesToWorkouts } from '../server/utils/repositories/workoutStreamRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { activityRecommendationRepository } from '../server/utils/repositories/activityRecommendationRepository'
import { failRecommendation } from '../server/utils/recommendation-failure'
import { recommendationRepository } from '../server/utils/repositories/recommendationRepository'
import { sportSettingsRepository } from '../server/utils/repositories/sportSettingsRepository'
import { availabilityRepository } from '../server/utils/repositories/availabilityRepository'
import {
  formatUserDate,
  getUserLocalDate,
  formatDateUTC,
  calculateAge,
  getEndOfLocalDateUTC,
  getStartOfLocalDateUTC,
  getTimestampDateKey,
  daysUntilStoredDay
} from '../server/utils/date'
import {
  addOpenLoad,
  calculateProjectedPMC,
  getCurrentFitnessSummary,
  correctWorkoutLoads
} from '../server/utils/training-stress'
import { plannedTss } from '../server/utils/planned-tss'
import { describeUnknownRaceLoads, loadRaceLoads } from '../server/utils/plans/race-load'
import { analyzeWellness } from '../server/utils/services/wellness-analysis'
import { getCheckinHistoryContext } from '../server/utils/services/checkin-service'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { metabolicService } from '../server/utils/services/metabolicService'
import {
  dietaryConstraintValues,
  namesExcludedFood
} from '../server/utils/nutrition/dietary-constraints'
import { nutritionSettingsRepository } from '../server/utils/repositories/nutritionSettingsRepository'
import { checkQuota } from '../server/utils/quotas/engine'
import { releaseRecommendationUsage, releaseRunUsage } from '../server/utils/quotas/run-usage'
import { userReportsQueue } from './queues'
import { NO_TRAINING_HISTORY } from './utils/training-history'
import { filterGoalsForContext } from '../server/utils/goal-context'
import { sortGoalsByPriority } from '../server/utils/goal-priority'
import { PLAN_SPORTS } from '../shared/plan-sports'
import { raceTypesOfGoal } from '../shared/race-types'
import {
  formatPromptWeight,
  formatPromptHeight,
  formatPromptDistance
} from '../server/utils/ai-prompt-format'
import {
  emailNewRecommendation,
  getDecisionLabel
} from '../server/utils/daily-recommendation-email'
import {
  createUserNotification,
  notificationEventId,
  updateUnreadNotification
} from '../server/utils/notifications'
import { sendExpoPushToUser } from '../server/utils/expo-push'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'
import {
  getMoodLabel,
  getStressLabel,
  getFatigueLabel,
  getSorenessLabel,
  getMotivationLabel,
  getHydrationLabel,
  getInjuryLabel,
  getCanonicalWellnessStress
} from '../server/utils/wellness'
import {
  formatWellnessEventsForPrompt,
  getActiveWellnessEventsForDate,
  getWellnessEventOverlaysForUser
} from '../server/utils/services/wellnessEventService'
import {
  ATHLETE_AUTONOMY_PROMPT_BLOCK,
  attachRecommendationGuardrails,
  buildCalendarSourceOfTruthPrompt,
  NOTHING_PLANNED_PROMPT_BLOCK,
  buildRecommendationTargetSnapshot,
  isTargetChanged,
  OPEN_PLANNED_WORKOUT_WHERE,
  withoutPlannedWorkout
} from '../server/utils/recommendation-guardrails'
import {
  followUpManualRun,
  isOvertakenInQueue,
  noteManualRunInputs,
  noteRunInputs,
  renewIfChangedDuringRun,
  type AutomaticRun
} from '../server/utils/recommendation-renewal'

import { registerTaskHandler } from '../server/utils/task-registry'
import {
  BACKGROUND_AI_RETRY,
  isRetryAttempt,
  willRetryTask,
  type TaskAttemptContext
} from '../server/utils/task-retry'
import { PlanChangedMeanwhileError } from '../server/utils/integration-errors'
import { SUPERSEDED_RUN_RESULT } from '../server/utils/analysis-run'
import { allowsAutomaticAi } from '../server/utils/ai-consent'
import { findSportProfile } from '../shared/sport-family'
import { findShownFtp } from '../server/utils/workout-ftp'
import { formatSportZones } from '../server/utils/sport-zones-prompt'

interface RecommendationAnalysis {
  recommendation: 'proceed' | 'modify' | 'reduce_intensity' | 'rest'
  confidence: number
  reasoning: string
  planned_workout?: {
    id?: string
    original_title: string
    original_tss: number
    original_duration_min: number
  }
  suggested_modifications?: {
    action: string
    new_title: string
    new_type?: string
    new_tss: number
    new_duration_min: number
    zone_adjustments: string
    description: string
  }
  recovery_analysis?: {
    hrv_status: string
    sleep_quality: string
    fatigue_level: string
    readiness_score: number
  }
  meal_recommendation?: {
    item: string
    carbs: number
    absorptionType: 'RAPID' | 'FAST' | 'BALANCED' | 'DENSE' | 'HYPER_LOAD'
    timing: string
    reasoning: string
    /** The fueling window the advice was made for. Set by us, not by the model. */
    windowType?: string
    windowKey?: string
    plannedWorkoutIds?: string[]
  }
  key_factors?: string[]
}

const recommendationSchema = {
  type: 'object',
  properties: {
    recommendation: {
      type: 'string',
      enum: ['proceed', 'modify', 'reduce_intensity', 'rest']
    },
    confidence: { type: 'number' },
    reasoning: { type: 'string' },
    planned_workout: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        original_title: { type: 'string' },
        original_tss: { type: 'number' },
        original_duration_min: { type: 'number' }
      }
    },
    suggested_modifications: {
      type: 'object',
      properties: {
        action: { type: 'string' },
        new_title: { type: 'string' },
        new_type: {
          type: 'string',
          description:
            'The sport of the session. Keep that of the planned workout unless the change is about it.',
          enum: [...PLAN_SPORTS, 'Rest']
        },
        new_tss: { type: 'number' },
        new_duration_min: { type: 'number' },
        zone_adjustments: { type: 'string' },
        description: { type: 'string' }
      }
    },
    recovery_analysis: {
      type: 'object',
      properties: {
        hrv_status: { type: 'string' },
        sleep_quality: { type: 'string' },
        fatigue_level: { type: 'string' },
        readiness_score: { type: 'number' }
      }
    },
    meal_recommendation: {
      type: 'object',
      properties: {
        item: { type: 'string' },
        carbs: { type: 'number' },
        absorptionType: {
          type: 'string',
          enum: ['RAPID', 'FAST', 'BALANCED', 'DENSE', 'HYPER_LOAD']
        },
        timing: { type: 'string' },
        reasoning: { type: 'string' }
      }
    },
    key_factors: {
      type: 'array',
      items: { type: 'string' }
    }
  },
  required: ['recommendation', 'confidence', 'reasoning']
}

function plannedRecommendationSchema(ids: string[]) {
  const planned = recommendationSchema.properties.planned_workout
  return {
    ...recommendationSchema,
    required: [...recommendationSchema.required, 'planned_workout'],
    properties: {
      ...recommendationSchema.properties,
      planned_workout: {
        ...planned,
        required: ['id'],
        properties: { ...planned.properties, id: { type: 'string', enum: ids } }
      }
    }
  }
}

const { planned_workout: _plannedWorkout, ...unplannedProperties } = recommendationSchema.properties

/** For a day without a planned workout: there is nothing to proceed with or to reduce. */
const unplannedRecommendationSchema = {
  ...recommendationSchema,
  properties: {
    ...unplannedProperties,
    recommendation: { type: 'string', enum: ['modify', 'rest'] }
  }
}

function recommendationEvent(today: Date) {
  return 'recommendation-ready:' + today.toISOString().slice(0, 10)
}

async function wasNotifiedToday(userId: string, today: Date, recommendationId: string) {
  const earlier = await prisma.activityRecommendation.findFirst({
    where: { userId, date: today, status: 'COMPLETED', id: { not: recommendationId } },
    select: { id: true }
  })
  if (!earlier) return false
  return !!(await prisma.userNotification.findFirst({
    where: { userId, id: notificationEventId(userId, recommendationEvent(today)) },
    select: { id: true }
  }))
}

/** Whether no newer advice for the day has finished before this one. */
async function isLatestAdvice(userId: string, today: Date, recommendationId: string) {
  const latest = await prisma.activityRecommendation.findFirst({
    where: { userId, date: today, status: 'COMPLETED' },
    orderBy: { createdAt: 'desc' },
    select: { id: true }
  })
  return latest?.id === recommendationId
}

export async function runRecommendTodayActivity(
  payload: {
    userId: string
    date: Date
    recommendationId?: string
    userFeedback?: string
    source?: 'AUTOMATIC' | 'MANUAL'
    /** For the daily email of this day (yyyy-MM-dd): starts only that day, is sent when it ends. */
    emailForDay?: string
    /** Started by a sync to replace advice of today. */
    isRenewal?: boolean
    /** Set for each automatic run, except those queued by an earlier release. */
    run?: AutomaticRun
  },
  context?: TaskAttemptContext
) {
  const {
    userId,
    date: payloadDate,
    recommendationId,
    userFeedback,
    source = 'MANUAL',
    emailForDay,
    isRenewal,
    run
  } = payload

  logger.log("Starting today's activity recommendation", { userId, payloadDate, source })

  // An attempt that ends without a saved recommendation takes nothing from the allowance.
  let usageId: string | undefined
  const releaseUsage = async () => {
    if (usageId) await releaseRunUsage({ userId, operation: 'activity_recommendation', usageId })
    usageId = undefined
  }

  try {
    if (recommendationId && isRetryAttempt(context)) {
      const current = await activityRecommendationRepository.findById(recommendationId, userId)
      if (!current || current.status === 'COMPLETED') return SUPERSEDED_RUN_RESULT
      // An attempt that died after the model had answered could not do this itself.
      await releaseRecommendationUsage(recommendationId)
    }

    // An automatic run stores nothing before it has the advice.
    const saved = run ? await activityRecommendationRepository.findById(run.id, userId) : null
    if (run && !saved && isRetryAttempt(context)) await releaseRecommendationUsage(run.id)

    const aiSettings = await getUserAiSettings(userId)
    // The athlete did not ask for a renewal, so it leaves the allowance for their own requests alone.
    const counted = !isRenewal

    // Check Quota
    try {
      if (!saved) await checkQuota(userId, 'activity_recommendation')
    } catch (quotaError: any) {
      if (quotaError.statusCode === 429) {
        logger.warn('Activity recommendation quota exceeded', { userId, recommendationId })
        if (recommendationId) {
          await activityRecommendationRepository.update(recommendationId, userId, {
            status: 'FAILED',
            reasoning: 'Quota exceeded. Upgrade your plan for higher limits.'
          })
        }
        return { success: false, reason: 'QUOTA_EXCEEDED' }
      }
      throw quotaError
    }

    // 1. Fetch User Profile & Timezone FIRST to establish "Today" correctly
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        ftp: true,
        weight: true,
        weightUnits: true,
        weightSourceMode: true,
        height: true,
        heightUnits: true,
        maxHr: true,
        timezone: true,
        lthr: true,
        dob: true,
        sex: true,
        language: true,
        uiLanguage: true,
        nutritionTrackingEnabled: true,
        aiAutoAnalyzeReadiness: true,
        aiConsentGranted: true,
        distanceUnits: true,
        temperatureUnits: true
      }
    })

    const userTimezone = user?.timezone || 'UTC'
    const nutritionEnabled = user?.nutritionTrackingEnabled ?? true
    const userAge = calculateAge(user?.dob, userTimezone)
    const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
      weight: user?.weight,
      weightSourceMode: user?.weightSourceMode,
      weightUnits: user?.weightUnits
    })

    // Fetch Email Preferences
    const emailPrefs = await prisma.emailPreference.findUnique({
      where: { userId_channel: { userId, channel: 'EMAIL' } }
    })

    logger.log('Proceeding with recommendation using latest available context.')

    // Logic Check: If AUTOMATIC, ensure aiAutoAnalyzeReadiness is enabled
    if (source === 'AUTOMATIC' && !(user?.aiAutoAnalyzeReadiness && allowsAutomaticAi(user))) {
      logger.log('EXIT: Auto-analyze readiness disabled for user.')
      return { success: true, skipped: true, reason: 'AUTO_ANALYZE_DISABLED' }
    }

    // 3. Calculate Effective Today based on User's Timezone
    // This fixes issues where server time (UTC) might be ahead/behind user's local "Today"
    const effectiveDate = getUserLocalDate(userTimezone)
    if (emailForDay && emailForDay !== formatDateUTC(effectiveDate, 'yyyy-MM-dd')) {
      logger.log('EXIT: The day of the email is over.', { userId, emailForDay })
      return { success: true, skipped: true, reason: 'EMAIL_DAY_OVER' }
    }
    if (run && run.day !== formatDateUTC(effectiveDate, 'yyyy-MM-dd')) {
      logger.log('EXIT: The day of the automatic run is over.', { userId, day: run.day })
      return { success: true, skipped: true, reason: 'DAY_OVER' }
    }
    const payloadDateObj = new Date(payloadDate)

    logger.log('Timezone Context', {
      userTimezone,
      effectiveDate: effectiveDate.toISOString(),
      payloadDate: payloadDateObj.toISOString()
    })

    // Manual feedback belongs to the local day of the processing placeholder.
    if (
      source === 'MANUAL' &&
      recommendationId &&
      effectiveDate.getTime() !== payloadDateObj.getTime()
    ) {
      await activityRecommendationRepository.failUnfinished(recommendationId, userId)
      return { success: true, skipped: true, reason: 'DAY_OVER' }
    }

    // Use effectiveDate for all subsequent queries
    const today = effectiveDate

    /** Tells the athlete. Repeating it for the same recommendation does no harm. */
    const announce = async (
      recommendation: { id: string; reasoning: string },
      decisionLabel: string
    ) => {
      if (source === 'AUTOMATIC') {
        if (getUserLocalDate(userTimezone).getTime() !== today.getTime()) {
          logger.log('Not announced: its day is over.', { recommendationId: recommendation.id })
          return
        }
        try {
          // The newer one is announced instead, or the athlete is waiting for it.
          if (run && (await renewIfChangedDuringRun(userId, run, emailForDay))) return
        } catch (error) {
          logger.warn('Failed to look for data that arrived during the run', { userId, error })
        }
      }

      // Inbox + Expo push for AUTOMATIC daily recommendations (companion app)
      const {
        ready: title,
        label,
        lang
      } = dailyRecommendationCopy(dailyRecommendationLocale(user), decisionLabel)
      const day = new Intl.DateTimeFormat(lang, {
        timeZone: 'UTC',
        month: 'long',
        day: 'numeric'
      }).format(today)
      const notice = {
        title,
        // Its link opens the advice of the day on which it is read.
        message: `${day}: ${label}`,
        icon: 'i-lucide-zap',
        link: '/today'
      }
      const event = recommendationEvent(today)
      try {
        const isNew =
          source === 'AUTOMATIC' && !(await wasNotifiedToday(userId, today, recommendation.id))
        const notification = isNew
          ? await createUserNotification(userId, notice, event).catch((error) => {
              if (error?.code === 'P2002') return null
              throw error
            })
          : null
        if (notification) {
          await sendExpoPushToUser(userId, {
            title,
            body: label,
            type: 'RECOMMENDATION_READY',
            path: '/today',
            notificationId: notification.id,
            extra: { recommendationId: recommendation.id }
          })
        } else if (await isLatestAdvice(userId, today, recommendation.id)) {
          await updateUnreadNotification(userId, event, notice)
        }
      } catch (error) {
        logger.warn('Failed to notify about recommendation', {
          recommendationId: recommendation.id,
          error
        })
      }

      await emailNewRecommendation({
        userId,
        today,
        eventKey: `DAILY_RECOMMENDATION_${recommendation.id}`,
        decision: decisionLabel,
        reasoning: recommendation.reasoning,
        source,
        timezone: userTimezone,
        preferences: emailPrefs,
        emailForDay
      })
    }

    if (saved) {
      const { guardrails } = (saved.analysisJson ?? {}) as {
        guardrails?: { plannedWorkoutCandidateCount?: number }
      }
      await announce(
        saved,
        getDecisionLabel(saved.recommendation, !!guardrails?.plannedWorkoutCandidateCount)
      )
      return SUPERSEDED_RUN_RESULT
    }

    if (run && (await isOvertakenInQueue(userId, run, { isRenewal, emailForDay, userFeedback }))) {
      logger.log('EXIT: The athlete has newer advice.', { userId })
      return { success: true, skipped: true, reason: 'NEWER_ADVICE' }
    }

    // Before the data is read, so that no change of it goes unnoticed.
    const readAt = run ? await noteRunInputs(userId, run) : undefined
    const isNoted =
      !run && !!recommendationId && (await noteManualRunInputs(userId, recommendationId, today))

    // `today` is a calendar date (UTC midnight), not an instant: take its local day bounds.
    const recentWorkoutsStartDate = getStartOfLocalDateUTC(
      userTimezone,
      formatDateUTC(new Date(today.getTime() - 6 * 24 * 60 * 60 * 1000))
    )
    const recentWorkoutsEndDate = getEndOfLocalDateUTC(userTimezone, formatDateUTC(today))

    // Fetch remaining data
    const [
      plannedWorkouts,
      markedDone,
      todayMetric,
      recentWorkouts,
      athleteProfile,
      rawActiveGoals,
      futureWorkouts,
      currentPlan,
      upcomingEvents,
      currentFitness,
      focusedRecommendations,
      sportSettings,
      todayAvailability,
      weeklyAvailability,
      mealTargetContext,
      wellnessEvents
    ] = await Promise.all([
      // Today's planned workouts (Fetch ALL to handle multi-session days)
      prisma.plannedWorkout.findMany({
        where: {
          userId,
          date: today,
          ...OPEN_PLANNED_WORKOUT_WHERE
        },
        // Prioritize hardest workout; one without a load is not known to be hard.
        orderBy: { tss: { sort: 'desc', nulls: 'last' } }
      }),

      // Done today without a recording, such as strength training without a watch
      prisma.plannedWorkout.findMany({
        where: { userId, date: today, ...OPEN_PLANNED_WORKOUT_WHERE, completed: true },
        select: { title: true, type: true, durationSec: true, tss: true }
      }),

      // Today's recovery metrics from Wellness table (WHOOP, Intervals.icu, etc.)
      wellnessRepository.getByDate(userId, today),

      // Last 7 days of workouts for context
      workoutRepository
        .getForUser(userId, {
          startDate: recentWorkoutsStartDate,
          endDate: recentWorkoutsEndDate,
          orderBy: { date: 'desc' },
          includeDuplicates: false,
          include: {
            plannedWorkout: true
          }
        })
        .then((workouts) => attachZoneTimesToWorkouts(workouts)),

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
          title: true,
          type: true,
          eventType: true,
          description: true,
          targetDate: true,
          eventDate: true,
          priority: true,
          events: { where: { userId }, select: { subType: true, date: true, endDate: true } }
        }
      }),

      // Future planned workouts (next 14 days)
      prisma.plannedWorkout.findMany({
        where: {
          userId,
          ...OPEN_PLANNED_WORKOUT_WHERE,
          date: {
            gt: today,
            lte: new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000)
          }
        },
        orderBy: { date: 'asc' },
        select: {
          date: true,
          title: true,
          type: true,
          tss: true,
          durationSec: true,
          description: true
        }
      }),

      // Current active training plan
      readCurrentPlan(userId, today),

      // Upcoming Events (next 14 days)
      prisma.event.findMany({
        where: {
          userId,
          ...notEndedEventWhere(today),
          date: { lte: new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000) }
        },
        orderBy: { date: 'asc' }
      }),

      // Keep prompt metrics aligned with the dashboard/source-of-truth widget values.
      getCurrentFitnessSummary(userId, undefined, {
        adjustForTodayUncompletedPlannedTSS: true,
        timezone: userTimezone
      }),

      // Pinned/Focused recommendations
      recommendationRepository.list(userId, { isPinned: true, status: 'ACTIVE' }),

      // Sport Settings (New centralized system)
      sportSettingsRepository.getByUserId(userId),

      // Today's Training Availability
      availabilityRepository.getForDay(userId, today.getUTCDay()),

      // Full weekly training availability (for forward-looking guidance)
      availabilityRepository.getFullSchedule(userId),

      // Canonical metabolic meal target context (same engine as nutrition charts)
      nutritionEnabled
        ? metabolicService.getMealTargetContext(userId, today, new Date())
        : Promise.resolve(null),

      getWellnessEventOverlaysForUser(userId, {
        startDate: new Date(today.getTime() - 14 * 24 * 60 * 60 * 1000),
        endDate: today,
        loggedEventsTimezone: userTimezone
      })
    ])
    const activeGoals = filterGoalsForContext(
      sortGoalsByPriority(rawActiveGoals),
      userTimezone,
      today
    )
    const goalRaceTypes = activeGoals.flatMap(raceTypesOfGoal)

    // Identify primary workout for linking (DB only allows 1:1) and logic fallback
    const primaryPlannedWorkout = plannedWorkouts[0] || null

    // Build today's availability summary
    const availabilityContext = todayAvailability
      ? `\nTODAY'S TRAINING AVAILABILITY (free time windows, NOT planned sessions):\n${availabilityRepository.formatForPrompt(todayAvailability)}\n`
      : ''
    const weeklyAvailabilityContext =
      weeklyAvailability.length > 0
        ? `\nWEEKLY TRAINING AVAILABILITY (free time windows, NOT planned sessions):\n${availabilityRepository.formatForPrompt(weeklyAvailability)}\n`
        : ''

    // --- CHECK FOR AND RUN WELLNESS ANALYSIS IF MISSING ---
    // If we have a wellness record (todayMetric) but no AI analysis, run it now.
    // This ensures we always have the AI context for the recommendation.
    let enrichedTodayMetric = todayMetric

    if (
      todayMetric &&
      (!todayMetric.aiAnalysisJson || todayMetric.aiAnalysisStatus !== 'COMPLETED')
    ) {
      logger.log('Wellness analysis missing for today, running inline...', {
        wellnessId: todayMetric.id
      })
      try {
        await checkQuota(userId, 'wellness_analysis')
        const result = await analyzeWellness(todayMetric.id, userId, undefined, counted)
        if (result.success && result.analysis) {
          enrichedTodayMetric = {
            ...todayMetric,
            aiAnalysisJson: result.analysis as any,
            aiAnalysisStatus: 'COMPLETED'
          }
          logger.log('Inline wellness analysis completed successfully')
        }
      } catch (err: any) {
        if (err?.statusCode === 429) {
          logger.warn('Inline wellness analysis skipped due to quota', {
            userId,
            wellnessId: todayMetric.id
          })
        } else {
          logger.error('Failed to run inline wellness analysis', { err })
        }
        // We continue without the analysis rather than failing the whole recommendation
      }

      if (enrichedTodayMetric === todayMetric) {
        // The values may have been corrected meanwhile, which also drops their analysis. An
        // unfinished status means that a stored analysis is about earlier values.
        const latest = await wellnessRepository.getByDate(userId, today)
        enrichedTodayMetric =
          latest && latest.aiAnalysisStatus !== 'COMPLETED'
            ? { ...latest, aiAnalysisJson: null }
            : latest
      }
    }

    if (enrichedTodayMetric) {
      enrichedTodayMetric = {
        ...enrichedTodayMetric,
        stress: getCanonicalWellnessStress(enrichedTodayMetric)
      }
    }

    logger.log('Data fetched', {
      plannedWorkoutsCount: plannedWorkouts.length,
      hasTodayMetric: !!enrichedTodayMetric,
      recentWorkoutsCount: recentWorkouts.length,
      hasAthleteProfile: !!athleteProfile,
      activeGoalsCount: activeGoals.length,
      futureWorkoutsCount: futureWorkouts.length,
      upcomingEventsCount: upcomingEvents.length,
      currentFitness
    })

    // Calculate Projected PMC Trends
    // The current values cover today's completed workouts; the projection also needs the open ones.
    // A race without a session on the calendar is no rest day
    const futureLoads = futureWorkouts.map((w) => ({ date: w.date, tss: plannedTss(w) }))
    const races = await loadRaceLoads(
      userId,
      today,
      new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000),
      userTimezone,
      futureLoads
    )
    const endOfToday = addOpenLoad(currentFitness, [
      ...plannedWorkouts.map((w) => ({ tss: plannedTss(w) })),
      ...races.workloads.filter((race) => race.date.getTime() === today.getTime())
    ])
    const projectedMetrics = calculateProjectedPMC(
      new Date(today.getTime() + 24 * 60 * 60 * 1000),
      new Date(today.getTime() + 14 * 24 * 60 * 60 * 1000),
      endOfToday.ctl,
      endOfToday.atl,
      [...futureLoads, ...races.workloads]
    )

    // Calculate local time context
    const now = new Date()
    const localTime = now.toLocaleTimeString('en-US', {
      timeZone: userTimezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    })

    // Use target date string for the prompt to ensure alignment with "Today"
    // Since 'today' is now strictly User Local Date @ UTC Midnight,
    // toISOString().split('T')[0] will give the correct YYYY-MM-DD
    const targetDateStr = formatDateUTC(today, 'yyyy-MM-dd')

    // `today` is a date-only value stored at UTC midnight, so keep display formatting
    // anchored to its calendar date instead of re-zoning it like a timestamp.
    const localDate = formatDateUTC(today, 'EEEE, MMMM d, yyyy')

    // Split workouts into "Today's" and "Past"
    const todaysWorkouts = recentWorkouts.filter(
      (w) => getTimestampDateKey(w.date, userTimezone) === targetDateStr
    )
    const pastWorkouts = recentWorkouts.filter(
      (w) => getTimestampDateKey(w.date, userTimezone) !== targetDateStr
    )

    const doneWithoutRecording = markedDone
      .filter(({ type }) => type !== 'Rest')
      .map(({ title, type, durationSec, tss }) => {
        const planned = [
          type,
          durationSec && `${Math.round(durationSec / 60)} minutes planned`,
          tss && `${Math.round(tss)} TSS planned`
        ].filter(Boolean)
        return `- ${title}${planned.length ? ` (${planned.join(', ')})` : ''}`
      })
      .join('\n')

    // Build athlete profile context
    let athleteContext = ''
    if (athleteProfile?.analysisJson) {
      const profile = athleteProfile.analysisJson as any
      athleteContext = `
ATHLETE PROFILE (Generated ${formatUserDate(athleteProfile.createdAt, userTimezone)}):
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

Planning Context:
${profile.planning_context?.current_focus ? `Current Focus: ${profile.planning_context.current_focus}` : ''}
${profile.planning_context?.limitations?.length ? `Limitations: ${profile.planning_context.limitations.join(', ')}` : ''}
${profile.planning_context?.opportunities?.length ? `Opportunities: ${profile.planning_context.opportunities.join(', ')}` : ''}
`
    } else {
      athleteContext = `
ATHLETE BASIC INFO:
- Age: ${userAge || 'Unknown'}
- Sex: ${user?.sex || 'Unknown'}
- Height: ${formatPromptHeight(user?.height, user?.heightUnits)}
- FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(effectiveWeight.value, user?.weightUnits)}
- Preferred Language: ${user?.language || 'English'}
- W/kg: ${user?.ftp && effectiveWeight.value ? (user.ftp / effectiveWeight.value).toFixed(2) : 'Unknown'}
- Max HR: ${user?.maxHr || 'Unknown'} bpm
Note: No structured athlete profile available yet. Generate one for better recommendations.
`
    }

    // Add Sport Specific Profiles to context
    if (sportSettings.length > 0) {
      athleteContext += `\nSPORT SPECIFIC SETTINGS:\n`
      for (const s of sportSettings) {
        const types = s.isDefault ? 'Fallback/Generic' : s.types.join(', ')
        athleteContext += `- **${s.name || (s.isDefault ? 'Default' : 'Profile')}** (${types}): FTP=${s.ftp || 'N/A'}W, LTHR=${s.lthr || 'N/A'}bpm, MaxHR=${s.maxHr || 'N/A'}bpm\n`
      }
    }

    // Add goals context
    if (activeGoals.length > 0) {
      athleteContext += `
      
CURRENT GOALS:
${activeGoals
  .map((g) => {
    const daysToTarget = g.targetDate
      ? daysUntilStoredDay(new Date(g.targetDate), userTimezone)
      : null
    const daysToEvent = g.eventDate ? daysUntilStoredDay(new Date(g.eventDate), userTimezone) : null

    let goalLine = `- [${g.priority}] ${g.title} (${g.type})`
    if (g.description) goalLine += ` - ${g.description}`
    if (daysToTarget !== null) goalLine += ` | ${daysToTarget} days to target`
    if (daysToEvent !== null) goalLine += ` | Event in ${daysToEvent} days`

    return goalLine
  })
  .join('\n')}
`
    }

    // Build plan context
    const isWeekOff = Boolean(currentPlan.trainingWeek && isRestWeek(currentPlan.trainingWeek))
    let planContext = ''
    if (currentPlan.week) {
      const { week, weeklyPlan, trainingWeek } = currentPlan
      const focus =
        (weeklyPlan?.planJson as any)?.weekSummary ||
        trainingWeek?.focusLabel ||
        trainingWeek?.focus
      planContext = `
CURRENT TRAINING PLAN:
- Weekly Focus: ${focus || 'Not specified'}
- Week TSS Target: ${isWeekOff ? '0 (planned week off)' : week.targetTss ? Math.round(week.targetTss) : 'Unknown'}
- Scheduled This Week: ${week.workoutCount} workouts, ${week.totalTss} TSS
`
    }
    const planNotes = describePlanOfDay(currentPlan.planOfDay, userTimezone, today)
    if (planNotes.length > 0) planContext += `\nTRAINING PLAN NOTES: ${planNotes.join(' ')}\n`

    // Build upcoming events summary
    let eventsContext = ''
    if (upcomingEvents.length > 0) {
      eventsContext = `
UPCOMING EVENTS (Next 14 Days):
${upcomingEvents
  .map(
    (e) =>
      `- ${formatDateUTC(e.date, 'EEE MMM dd')}: ${e.title} (${e.subType || e.type || 'Event'}) - ${describeRacePriority(e.priority)}${eventDayCount(e) > 1 ? ` - ${describeEventDates(e)}` : ''}`
  )
  .join('\n')}
${multiDayEventGuidance(upcomingEvents)}
`
    }

    // Build upcoming workouts summary (Next 14 Days)
    let upcomingContext = ''
    if (futureWorkouts.length > 0) {
      upcomingContext = `
UPCOMING PLANNED WORKOUTS (Next 14 Days):
${futureWorkouts
  .map((w) => `- ${formatDateUTC(w.date, 'EEE dd')}: ${w.title} (TSS: ${w.tss || 'N/A'})`)
  .join('\n')}
`
    }

    // Build Projected Metrics Context
    let metricsContext = ''
    // Without any training on record it would start from a fitness of zero, which is not known.
    if (projectedMetrics.length > 0 && currentFitness.day !== null) {
      metricsContext = `
PROJECTED FITNESS TRENDS (Next 14 Days based on plan):
${projectedMetrics
  .map(
    (m) =>
      `- ${formatDateUTC(m.date, 'EEE dd')}: CTL=${Math.round(m.ctl)}, TSB=${Math.round(m.tsb)}`
  )
  .join('\n')}
${describeUnknownRaceLoads(races.unknown)}
`
    }

    // Build zone definitions for the sport of each of today's sessions
    let zoneDefinitions = ''
    const todayTypes = [...new Set(plannedWorkouts.map((w) => w.type).filter(Boolean))]
    for (const type of todayTypes.length > 0 ? todayTypes : [null]) {
      const profile: any = findSportProfile<any>(sportSettings, type)
      if (!profile) continue
      const general = profile.ftp || user?.ftp
      const ftp = type ? await findShownFtp(userId, { date: today, type }, general) : profile.ftp
      zoneDefinitions += `**Applicable Zones for ${type || 'Today'} (Profile: ${profile.name}):**\n`
      zoneDefinitions += formatSportZones(profile, {
        type,
        ftp,
        distanceUnits: user?.distanceUnits
      })
      zoneDefinitions += '\n'
    }

    // Build Wellness Analysis Context
    let wellnessAnalysisContext = ''
    if (enrichedTodayMetric?.aiAnalysisJson) {
      const analysis = enrichedTodayMetric.aiAnalysisJson as any
      wellnessAnalysisContext = `
TODAY'S WELLNESS ANALYSIS (AI Generated):
- Status: ${analysis.status ? analysis.status.toUpperCase() : 'Unknown'}
- Summary: ${analysis.executive_summary || 'N/A'}
${analysis.recommendations ? 'Recommendations:\n' + analysis.recommendations.map((r: any) => `  * ${r.title}: ${r.description}${r.type ? ` (${r.type})` : ''}`).join('\n') : ''}
`
    }

    const activeWellnessEvents = getActiveWellnessEventsForDate(wellnessEvents, today)
    const activeWellnessEventsContext =
      activeWellnessEvents.length > 0
        ? activeWellnessEvents
            .map((event) => `${event.label}${event.description ? ` (${event.description})` : ''}`)
            .join(', ')
        : 'None'
    const wellnessEventsContext = formatWellnessEventsForPrompt(
      wellnessEvents,
      userTimezone,
      'WELLNESS EVENT CONTEXT (Last 14 Days)'
    )

    const missingSubjectiveMetrics = enrichedTodayMetric
      ? [
          enrichedTodayMetric.stress == null ? 'stress' : null,
          enrichedTodayMetric.fatigue == null ? 'fatigue' : null,
          enrichedTodayMetric.soreness == null ? 'soreness' : null,
          enrichedTodayMetric.mood == null ? 'mood' : null,
          enrichedTodayMetric.motivation == null ? 'motivation' : null
        ].filter((metric): metric is string => Boolean(metric))
      : ['stress', 'fatigue', 'soreness', 'mood', 'motivation']

    const subjectiveDataIntegrityContext = missingSubjectiveMetrics.length
      ? `
SUBJECTIVE DATA INTEGRITY:
- Missing subjective metrics today: ${missingSubjectiveMetrics.join(', ')}.
- Treat missing subjective metrics as "not reported today".
- Do NOT infer, estimate, or mention a numeric value for any missing subjective metric.
`
      : `
SUBJECTIVE DATA INTEGRITY:
- All core subjective metrics are present today.
`

    // Build canonical metabolic meal-target context
    const mealTargetContextText = mealTargetContext
      ? `
CANONICAL METABOLIC MEAL TARGET CONTEXT (Use this as nutrition source of truth):
- Tank Now: ${mealTargetContext.currentTank.percentage}% (State ${mealTargetContext.currentTank.state})
- Tank Advice: ${mealTargetContext.currentTank.advice}
${
  mealTargetContext.nextFuelingWindow
    ? `- Next/Active Window: ${mealTargetContext.nextFuelingWindow.type} | ${mealTargetContext.nextFuelingWindow.targetCarbs}g target, ${mealTargetContext.nextFuelingWindow.actualCarbs}g logged, ${mealTargetContext.nextFuelingWindow.unmetCarbs}g remaining`
    : '- Next/Active Window: none'
}
${
  mealTargetContext.suggestedIntakeNow
    ? `- Suggested Intake Now: ${mealTargetContext.suggestedIntakeNow.carbs}g (${mealTargetContext.suggestedIntakeNow.absorptionType}) - ${mealTargetContext.suggestedIntakeNow.timing}`
    : '- Suggested Intake Now: none needed'
}
`
      : ''

    // Food advice can turn up anywhere in the answer, so the whole prompt is bound by these
    const dietarySettings = await nutritionSettingsRepository.getByUserId(userId)
    const dietaryValues = dietaryConstraintValues(dietarySettings)
    const dietaryContext = dietaryValues.length
      ? `
DIETARY RESTRICTIONS (MUST FOLLOW in every part of your answer):
- Dietary Profile: ${dietarySettings?.dietaryProfile?.join(', ') || 'None'}
- Allergies: ${dietarySettings?.foodAllergies?.join(', ') || 'None'}
- Intolerances: ${dietarySettings?.foodIntolerances?.join(', ') || 'None'}
- Exclusions: ${dietarySettings?.lifestyleExclusions?.join(', ') || 'None'}
Never suggest a food or ingredient that breaks them. The food examples in these instructions never override them.
`
      : ''
    const bedtimeProtein = ['Casein', 'Cottage Cheese'].filter(
      (food) => !namesExcludedFood([food], dietaryValues)
    )
    const bedtimeExamples = bedtimeProtein.length
      ? `like ${bedtimeProtein.join(' or ')}`
      : 'from a source that fits the dietary restrictions'

    // Build focused recommendations context
    let focusedRecsContext = ''
    if (focusedRecommendations && focusedRecommendations.length > 0) {
      focusedRecsContext = `
CURRENT FOCUS AREAS (Pinned Recommendations):
${focusedRecommendations.map((r) => `- [${r.priority.toUpperCase()}] ${r.title}: ${r.description}`).join('\n')}
`
    }

    // Build Daily Check-in Summary
    const checkinHistory = await getCheckinHistoryContext(
      userId,
      new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000),
      today,
      userTimezone
    )

    const checkinsSummary = checkinHistory
      ? `\nDAILY CHECK-INS (Subjective Feedback - Last 7 Days):\n${checkinHistory}`
      : ''

    if (checkinHistory) {
      logger.log('Check-ins Summary for Prompt', { checkinChars: checkinHistory.length })
    }

    // Build current fitness context
    const currentStatusContext = `
CURRENT ATHLETE STATUS (Source of Truth):
${
  currentFitness.day === null
    ? NO_TRAINING_HISTORY
    : `- Chronic Training Load (CTL/Fitness): ${currentFitness.ctl.toFixed(1)}
- Acute Training Load (ATL/Fatigue): ${currentFitness.atl.toFixed(1)}
- Training Stress Balance (TSB/Form): ${currentFitness.tsb.toFixed(1)} (${currentFitness.formStatus.status})
- Status Description: ${currentFitness.formStatus.description}`
}
- Metrics Last Updated: ${currentFitness.lastUpdated ? formatUserDate(currentFitness.lastUpdated, userTimezone, 'MMM dd, HH:mm') : 'Unknown'}
`

    // Build comprehensive prompt
    const prompt = `You are a **${aiSettings.aiPersona}** expert cycling coach analyzing today's training for your athlete.
Adapt your analysis tone and recommendation style to match your **${aiSettings.aiPersona}** persona.

CURRENT CONTEXT:
- Date: ${localDate}
- Time: ${localTime}
- Timezone: ${userTimezone}
- Preferred Language: ${user?.language || 'English'} (CRITICAL: ALL analysis, reasoning, and text responses MUST be written in this language)

${currentStatusContext}

ATHLETE IDENTITY:
${formatAthleteIdentity(aiSettings)}
${aiSettings.aiContext ? `\nUSER PROVIDED CONTEXT / ABOUT ME / SPECIAL INSTRUCTIONS:\n${aiSettings.aiContext}\n` : ''}
${athleteContext}
${planContext}
${availabilityContext}
${weeklyAvailabilityContext}
${focusedRecsContext}

${dietaryContext}
TODAY'S PLANNED WORKOUT(S):
${
  plannedWorkouts.length > 0
    ? plannedWorkouts
        .map(
          (pw, i) => `
WORKOUT ${i + 1}${i === 0 ? ' (Primary)' : ''}:
- ID: ${pw.id}
- Title: ${pw.title}
- Duration: ${pw.durationSec ? Math.round(pw.durationSec / 60) : 'Unknown'} minutes
- TSS: ${pw.tss || 'Unknown'}
- Type: ${pw.type || 'Unknown'}
- Description: ${pw.description || 'None'}
`
        )
        .join('\n')
    : 'No workout planned for today'
}

${upcomingContext}
${eventsContext}
${metricsContext}
${buildCalendarSourceOfTruthPrompt([...plannedWorkouts, ...futureWorkouts])}
${primaryPlannedWorkout ? '' : NOTHING_PLANNED_PROMPT_BLOCK}
${ATHLETE_AUTONOMY_PROMPT_BLOCK}${HEALTH_SAFETY_RULES}

TODAY'S RECOVERY METRICS:
${
  enrichedTodayMetric
    ? `
- Recovery Score: ${enrichedTodayMetric.recoveryScore ?? 'Unknown'}${enrichedTodayMetric.recoveryScore !== null ? '%' : ''}
- HRV (rMSSD): ${enrichedTodayMetric.hrv ?? 'Unknown'} ms
- HRV (SDNN): ${enrichedTodayMetric.hrvSdnn ?? 'Unknown'} ms
- Resting HR: ${enrichedTodayMetric.restingHr ?? 'Unknown'} bpm
- Sleep: ${recordedSleepHours(enrichedTodayMetric)?.toFixed(1) ?? 'Unknown'} hours (Score: ${enrichedTodayMetric.sleepScore ?? 'Unknown'}%)
${enrichedTodayMetric.spO2 ? `- SpO2: ${enrichedTodayMetric.spO2}%` : ''}
- Subjective:
  * Stress: ${enrichedTodayMetric.stress ? enrichedTodayMetric.stress + '/10' : 'N/A'} (${getStressLabel(enrichedTodayMetric.stress)})
  * Fatigue: ${enrichedTodayMetric.fatigue ? enrichedTodayMetric.fatigue + '/10' : 'N/A'} (${getFatigueLabel(enrichedTodayMetric.fatigue)})
  * Soreness: ${enrichedTodayMetric.soreness ? enrichedTodayMetric.soreness + '/10' : 'N/A'} (${getSorenessLabel(enrichedTodayMetric.soreness)})
  * Mood: ${enrichedTodayMetric.mood ? enrichedTodayMetric.mood + '/10' : 'N/A'} (${getMoodLabel(enrichedTodayMetric.mood)})
  * Motivation: ${enrichedTodayMetric.motivation ? enrichedTodayMetric.motivation + '/10' : 'N/A'} (${getMotivationLabel(enrichedTodayMetric.motivation)})
  * Hydration: ${enrichedTodayMetric.hydration ?? 'N/A'} (${getHydrationLabel(enrichedTodayMetric.hydration)})
  * Injury: ${enrichedTodayMetric.injury ?? 'None'} (${getInjuryLabel(enrichedTodayMetric.injury)})
- Active Wellness Events Today: ${activeWellnessEventsContext}
`
    : 'No recovery data available'
}

${wellnessAnalysisContext}
${wellnessEventsContext}
${subjectiveDataIntegrityContext}
${mealTargetContextText}

${checkinsSummary}

TODAY'S COMPLETED TRAINING:
${todaysWorkouts.length > 0 ? buildWorkoutSummary(await correctWorkoutLoads(userId, todaysWorkouts), userTimezone, user?.distanceUnits, user?.temperatureUnits) : doneWithoutRecording ? '' : 'None so far'}
${doneWithoutRecording ? `Marked as done by the athlete, without a recording:\n${doneWithoutRecording}` : ''}

RECENT TRAINING (Last 7 days):
${pastWorkouts.length > 0 ? buildWorkoutSummary(await correctWorkoutLoads(userId, pastWorkouts), userTimezone, user?.distanceUnits, user?.temperatureUnits) : 'No recent workouts'}

${
  userFeedback
    ? `USER FEEDBACK / OBJECTION:
"${userFeedback}"
IMPORTANT: The user has explicitly provided this feedback. You MUST take it into account and adjust your recommendation accordingly. If they say they are tired, recommend rest or easy. If they want to push, allow it if safety permits.`
    : ''
}

CRITICAL INSTRUCTIONS:
1. ALWAYS use the user's specific zones defined below for the relevant activity type.
2. PRIORITIZE the "CURRENT ATHLETE STATUS (Source of Truth)" metrics above for any fitness assessment.
3. IGNORE any conflicting TSB/CTL values found in the "ATHLETE PROFILE" section if they differ from the Source of Truth, as they may be stale summaries.
4. Refer to the "PROJECTED FITNESS TRENDS" for future state, but base your primary decision on the current TSB and recovery metrics.
5. RESPECT TRAINING AVAILABILITY: do not recommend sessions outside declared availability windows unless user feedback explicitly asks to override.
6. Never invent subjective scores. If stress, fatigue, soreness, mood, or motivation are missing, explicitly describe them as "not reported today" instead of assigning a value.
7. If a synced wellness event overlaps today or the recent biometrics downturn, explicitly call out that correlation in your reasoning and adjust the recommendation accordingly.
8. Treat future goals, athlete-profile themes, and event categories as planning context only. They do NOT make a workout scheduled unless that intensity appears in the planned workouts list.
9. Never frame the athlete's current ride, tour, or planned session as something you can abort or overwrite. You may only propose a safer alternative.

${zoneDefinitions}

When suggesting modifications (e.g. "Ride in Zone 2"), target ONLY the user's defined Z2 range for this specific sport. Never use generic percentages - always reference the provided zones first.

TASK:
${
  primaryPlannedWorkout
    ? "Return planned_workout.id exactly as listed for the workout you are discussing. Analyze whether the athlete should proceed with today's planned workout or modify it"
    : isWeekOff
      ? 'Today is part of a week off that the athlete planned. Recommend rest, do not ask about or suggest an optional session unless the athlete asks for one in their feedback, and explain it'
      : 'No open workout is planned for today. Advise whether the athlete should rest or could do an optional session'
} based on their current recovery state, recent training load, AND FUTURE PLANS. 

**IMPORTANT**: Pay close attention to the "AI Analysis Insights" in the RECENT TRAINING section. If recent workouts highlight persistent technical weaknesses, fatigue-related pacing issues, or specific improvement recommendations, incorporate those insights into today's guidance.

**PLANNED REST DAYS**: If the today's planned workout type is "Rest", your DEFAULT recommendation should be to **proceed with the rest day** (Rest). Only suggest modifying to a light activity if the athlete is exceptionally fresh (TSB > 10 and high recovery score) or if they specifically asked for a workout in their feedback. Recovery is a vital part of the training process.

DECISION CRITERIA:
1. **Recovery Status**:
   - Recovery < 33%: Strong recommendation for rest or active recovery (Zone 1).
   - Recovery 33-50%: Reduce intensity (cap at Zone 2/3).
   - Recovery 50-67%: Modify if workout is hard (Threshold+).
   - Recovery 67-80%: Proceed as planned.
   - Recovery > 80%: Good day for intensity.
   - A small drift is not a reason to change the session. When recovery is 67% or higher, the athlete reports low fatigue and soreness, and HRV, sleep or recovery are only a little below their average, keep the planned duration and intensity and mention the drift as something to watch. Illness, injury, pain, the other health rules, a very low current TSB and point 2 (future load and events) always come first.

2. **Future Load & Events (PROACTIVE LOAD MANAGEMENT)**:
   - Check the **Upcoming Events** list. If an 'A' or 'B' priority event is within 48-72 hours, ensure freshness (TSB > -10). Recommend tapering/easy rides if fatigue is high.
   - Review **Projected Fitness Trends**. If TSB is projected to drop below -30 (High Risk) in the next few days, consider reducing load TODAY to prevent overreaching, unless it is a planned "Overload Block".
   - If a massive workout (TSS > 150) is planned tomorrow, consider saving matches today.

**If Recovery Score is "Unknown"**: Infer recovery status from Sleep (quality/duration), HRV trends, and Resting HR.

- **Late in the day**: If it is late (e.g. > 20:00) and workout not done, suggest Rest or Short version.
- **Completed Training**: If user already trained today, recommend REST or mark as complete.

**NUTRITION & RECOVERY SENSOR (Hunger Sensor)**:
- If Sleep Score < 60% OR HRV Balance is "Low", explicitly recommend: "Consider 30-40g of slow-digesting protein (${bedtimeExamples}) before bed tonight to aid overnight repair."
- If Training Load > 100 TSS yesterday, recommend "Ensure you hit your carb targets to refill glycogen stores."

**MEAL RECOMMENDATION LOGIC**:
When the user has a workout today, provide a \`meal_recommendation\` based on:
1. **Canonical Meal Target Context Above**: This is the primary source of truth.
2. **The Time Gap**: Time between NOW and the next workout.
3. **The Tank Level**: Current "Live Energy" availability.
4. **Unmet Window Carbs**: Prefer closing remaining carbs in the next/active window.
3. **The Match**:
   - **Gap < 30m + Low Tank**: Recommend **RAPID** profile (Gel/Exogenous glucose).
   - **Gap 30-60m**: Recommend **FAST** profile (Fruit/White bread).
   - **Gap 60-120m**: Recommend **BALANCED** profile (Oats/Pasta).
   - **Recovery/Daily Base**: Recommend **DENSE** profile (Mixed meal with protein/fat).
   - **Pre-State 3 Night Before**: Recommend **HYPER_LOAD** (Large pasta meal).

If "Suggested Intake Now" is present in canonical context, keep your meal recommendation close to that target (within +/-10g carbs) unless you provide explicit safety rationale.

Absorption Profile Matrix for your guidance:
- RAPID: Liquid/Gel, Start 5m, Peak 15m.
- FAST: Fruit/Bread, Start 10m, Peak 30m.
- BALANCED: Oats/Pasta, Start 30m, Peak 60m.
- DENSE: Protein/Fats/Fiber, Start 45m, Peak 120m.
- HYPER_LOAD: Large Meal, Start 60m, Peak 180m.

Include this advice in your reasoning.${
      upcomingEvents.some((e) => e.subType === 'Social Ride') ||
      plannedWorkouts.some((w) => w.title?.toLowerCase().includes('social ride')) ||
      goalRaceTypes.includes('Social Ride')
        ? '\n\n**Social Ride**: Prioritize "Mental Freshness" and "Aerobic Base" over "Intensity". Recommend low-intensity, community-focused rides.'
        : ''
    }${
      upcomingEvents.some((e) => e.subType === 'Cyclotour') ||
      plannedWorkouts.some(
        (w) =>
          w.title?.toLowerCase().includes('cyclotour') ||
          w.title?.toLowerCase().includes('toertocht')
      ) ||
      goalRaceTypes.includes('Cyclotour')
        ? '\n\n**Cyclotour (Toertocht)**: Treat these as "Priority B or C" events. They require a mini-taper (2-3 days leading up) and a focused fueling plan due to their long duration, even if they aren\'t competitive races.'
        : ''
    }${
      upcomingEvents.some((e) => e.subType === 'Criterium') ||
      plannedWorkouts.some((w) => w.title?.toLowerCase().includes('criterium')) ||
      goalRaceTypes.includes('Criterium')
        ? '\n\n**Criterium**: Prioritize anaerobic capacity, high-intensity intervals (VO2 Max), and repeated sprint efforts. Focus on repeatability.'
        : ''
    }${
      upcomingEvents.some((e) => e.subType === 'Time Trial') ||
      plannedWorkouts.some((w) => w.title?.toLowerCase().includes('time trial')) ||
      goalRaceTypes.includes('Time Trial')
        ? '\n\n**Time Trial**: Focus on sustained threshold power (FTP), steady-state intervals, and pacing discipline.'
        : ''
    }${
      upcomingEvents.some((e) => e.subType === 'Road Race') ||
      plannedWorkouts.some((w) => w.title?.toLowerCase().includes('road race')) ||
      goalRaceTypes.includes('Road Race')
        ? '\n\n**Road Race**: Emphasize aerobic volume, sweet spot endurance, and the ability to handle repeatable surges.'
        : ''
    }${
      upcomingEvents.some((e) => e.subType === 'Gran Fondo') ||
      plannedWorkouts.some((w) => w.title?.toLowerCase().includes('gran fondo')) ||
      goalRaceTypes.includes('Gran Fondo')
        ? '\n\n**Gran Fondo**: Prioritize muscular endurance (low cadence work), long climbs, and overall aerobic durability.'
        : ''
    }

Provide specific, actionable recommendations with clear reasoning.
Maintain your **${aiSettings.aiPersona}** persona throughout.`

    logger.log(`Generating recommendation with Gemini (${aiSettings.aiModelPreference})`)

    // Generate recommendation
    const generated = await generateStructuredAnalysis<RecommendationAnalysis>(
      prompt,
      primaryPlannedWorkout
        ? plannedRecommendationSchema(plannedWorkouts.map((w) => w.id))
        : unplannedRecommendationSchema,
      aiSettings.aiModelPreference, // Use user preference
      {
        userId,
        operation: 'activity_recommendation',
        counted,
        entityType: 'ActivityRecommendation',
        entityId: recommendationId ?? run?.id,
        onUsageLogged: (id) => {
          if (counted) usageId = id
        }
      }
    )

    // Another attempt may bring a usable answer; this one gives its allowance back.
    if (typeof generated.reasoning !== 'string' || !generated.reasoning.trim()) {
      throw new Error('The AI answered without any advice')
    }

    const analysis: RecommendationAnalysis = primaryPlannedWorkout
      ? generated
      : withoutPlannedWorkout(generated)
    const target =
      plannedWorkouts.find((w) => w.id === analysis.planned_workout?.id) ??
      (plannedWorkouts.length === 1 ||
      (analysis.recommendation === 'rest' && !analysis.planned_workout?.id)
        ? primaryPlannedWorkout
        : null)
    if (target) {
      if (analysis.recommendation === 'rest' && !analysis.suggested_modifications) {
        analysis.suggested_modifications = {
          action: 'rest',
          new_type: 'Rest',
          new_title: dailyRecommendationCopy(dailyRecommendationLocale(user), 'REST').label,
          new_duration_min: 0,
          new_tss: 0,
          zone_adjustments: '',
          description: analysis.reasoning
        }
      }
      analysis.planned_workout = {
        id: target.id,
        original_title: target.title,
        original_tss: target.tss ?? 0,
        original_duration_min: Math.round((target.durationSec ?? 0) / 60)
      }
    } else if (plannedWorkouts.length) {
      delete analysis.planned_workout
      delete analysis.suggested_modifications
    }
    const meal = analysis.meal_recommendation
    if (meal && namesExcludedFood([meal.item, meal.reasoning], dietaryValues)) {
      delete analysis.meal_recommendation
    } else if (meal && mealTargetContext?.nextFuelingWindow) {
      // Lets the feed drop the advice once another window is next
      meal.windowType = mealTargetContext.nextFuelingWindow.type
      meal.windowKey = mealTargetContext.nextFuelingWindow.windowKey
      // Window keys are positions in the day, which another session can take over
      meal.plannedWorkoutIds = mealTargetContext.nextFuelingWindow.plannedWorkoutIds
    }

    const decisionLabel = getDecisionLabel(analysis.recommendation, !!primaryPlannedWorkout)

    logger.log('Analysis generated', { recommendation: analysis.recommendation })

    // The session may have been moved, done, changed or deleted while the model ran. The advice and its
    // reasoning are then about the old one, so the next attempt starts from the new plan.
    if (target) {
      const current = await prisma.plannedWorkout.findFirst({
        where: { id: target.id, userId, date: today, ...OPEN_PLANNED_WORKOUT_WHERE }
      })
      if (!current || isTargetChanged(current, buildRecommendationTargetSnapshot(target)!)) {
        throw new PlanChangedMeanwhileError()
      }
    }
    const plannedWorkoutLink = target ? { connect: { id: target.id } } : undefined

    // Update or create the recommendation
    let recommendation
    if (recommendationId) {
      // Check if recommendation still exists
      const exists = await activityRecommendationRepository.findById(recommendationId, userId)
      if (!exists) {
        logger.warn('Recommendation was deleted during generation, skipping update', {
          recommendationId
        })
        await releaseUsage()
        return { success: true, skipped: true, reason: 'RECOMMENDATION_DELETED' }
      }

      // Update the existing pending recommendation
      recommendation = await activityRecommendationRepository.update(recommendationId, userId, {
        recommendation: analysis.recommendation,
        confidence: analysis.confidence,
        reasoning: analysis.reasoning,
        analysisJson: attachRecommendationGuardrails(
          analysis as any,
          target,
          plannedWorkouts
        ) as any,
        plannedWorkout: plannedWorkoutLink,
        status: 'COMPLETED',
        modelVersion: 'gemini-2.0-flash-exp'
      })
    } else {
      // Fallback: create new recommendation if no ID provided
      recommendation = await activityRecommendationRepository.create({
        ...(run && { id: run.id, createdAt: readAt }),
        user: { connect: { id: userId } },
        date: today,
        recommendation: analysis.recommendation,
        confidence: analysis.confidence,
        reasoning: analysis.reasoning,
        analysisJson: attachRecommendationGuardrails(
          analysis as any,
          target,
          plannedWorkouts
        ) as any,
        plannedWorkout: plannedWorkoutLink,
        status: 'COMPLETED',
        modelVersion: 'gemini-2.0-flash-exp'
      })
    }

    usageId = undefined
    logger.log('Recommendation saved', {
      recommendationId: recommendation.id,
      decision: analysis.recommendation
    })

    if (isNoted) {
      try {
        await followUpManualRun(userId, recommendation.id, today, userFeedback)
      } catch (error) {
        logger.warn('Failed to look for data that arrived during the run', { userId, error })
      }
    }
    await announce({ id: recommendation.id, reasoning: analysis.reasoning }, decisionLabel)

    return {
      success: true,
      recommendationId: recommendation.id,
      recommendation: analysis.recommendation
    }
  } catch (error: any) {
    logger.error("Today's activity recommendation failed", {
      userId,
      recommendationId,
      error
    })
    await releaseUsage()
    // Another worker took this job over and was faster.
    if (run && error?.code === 'P2002') return SUPERSEDED_RUN_RESULT

    if (recommendationId && !willRetryTask(error, context)) {
      // The card shows `reasoning`, so the raw error stays in the log.
      logger.error('Recommendation generation failed permanently', {
        recommendationId,
        reason: error instanceof Error ? error.message : String(error)
      })
      try {
        await failRecommendation(userId, recommendationId, new Date(payloadDate))
      } catch (updateError) {
        logger.error('Failed to mark recommendation as FAILED', {
          recommendationId,
          updateError
        })
      }
    }

    throw error
  }
}

registerTaskHandler('recommend-today-activity', runRecommendTodayActivity)

export const recommendTodayActivityTask = task({
  id: 'recommend-today-activity',
  retry: BACKGROUND_AI_RETRY,
  // Up to two AI calls in a row, each bounded by the 240s request timeout.
  maxDuration: 600,
  queue: userReportsQueue,
  run: async (
    payload: {
      userId: string
      date: Date
      recommendationId?: string
      userFeedback?: string
      source?: 'AUTOMATIC' | 'MANUAL'
      emailForDay?: string
      isRenewal?: boolean
      run?: AutomaticRun
    },
    context
  ) => {
    return runRecommendTodayActivity(payload, context)
  }
})
