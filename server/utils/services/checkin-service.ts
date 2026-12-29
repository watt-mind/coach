import { randomUUID } from 'node:crypto'
import { recordedSleepHours } from '../wellness-edits'
import { journeyEventKind } from '../../../shared/journey-events'
import { formatAthleteIdentity } from '../athlete-identity'
import { HEALTH_SAFETY_RULES } from '../coach-safety'
import { formatStressScore, WORKOUT_LOAD_SELECT } from '../../../shared/training-load'
import { describeEventDates, notEndedEventWhere } from '../event-schedule'
import { describePlanOfDay, readPlanOfDay } from '../plans/plan-of-day'
import type { Prisma } from '@prisma/client'
import { CHECKIN_RUN_LIMIT_MS } from '../checkin-run'
import { dailyCheckinRepository } from '../repositories/dailyCheckinRepository'
import {
  formatUserDate,
  formatDateUTC,
  formatStoredDay,
  getUserLocalDate,
  getStartOfDaysAgoUTC,
  getEndOfLocalDateUTC,
  getUserTimezone,
  calculateAge
} from '../date'
import { auditLogRepository } from '../repositories/auditLogRepository'
import { generateStructuredAnalysis } from '../gemini'
import { prisma } from '../db'
import { workoutRepository } from '../repositories/workoutRepository'
import { wellnessRepository } from '../repositories/wellnessRepository'
import { bodyMetricResolver } from './bodyMetricResolver'
import { formatPromptWeight, formatPromptHeight, formatPromptDistance } from '../ai-prompt-format'
import { addOpenLoad, calculateProjectedPMC, getCurrentFitnessSummary } from '../training-stress'
import { describeUnknownRaceLoads, loadRaceLoads } from '../plans/race-load'
import { plannedTss } from '../planned-tss'
import { getUserAiSettings } from '../ai-user-settings'
import { checkQuota } from '../quotas/engine'
import { releaseRunUsage } from '../quotas/run-usage'
import { filterGoalsForContext } from '../goal-context'
import { getCalendarNoteDisplayEndDate } from '../calendar-notes'
import {
  getMoodLabel,
  getStressLabel,
  getFatigueLabel,
  getSorenessLabel,
  getMotivationLabel,
  getHydrationLabel,
  getInjuryLabel,
  getCanonicalWellnessStress
} from '../wellness'
import {
  ATHLETE_AUTONOMY_PROMPT_BLOCK,
  buildCalendarSourceOfTruthPrompt,
  OPEN_PLANNED_WORKOUT_WHERE
} from '../recommendation-guardrails'
import { registerTaskHandler } from '../task-registry'
import { dispatchTask } from '../task-dispatcher'
import { runDayTag } from '../run-day-tag'
import { userAllowsAutomaticAi } from '../ai-consent'
import { isRetryAttempt, type TaskAttemptContext } from '../task-retry'
import {
  ANALYSIS_RESULT_STATUSES,
  getFailedAttemptStatus,
  getOwnedAnalysisStatuses,
  SUPERSEDED_RUN_RESULT
} from '../analysis-run'
import { formatReadiness } from '../../../shared/readiness'
import { getReadinessScale } from '../readiness-scale'

const checkinSchema = {
  type: 'object',
  properties: {
    openingRemark: { type: 'string' },
    questions: {
      type: 'array',
      description: '3 to 5 questions, never empty',
      minItems: 3,
      maxItems: 5,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          reasoning: { type: 'string' }
        },
        required: ['text', 'reasoning']
      }
    }
  },
  required: ['openingRemark', 'questions']
}

interface CheckinAnalysis {
  openingRemark: string
  questions: Array<{
    text: string
    reasoning: string
  }>
}

export type DailyCheckinSource = 'auto' | 'user'

export type GenerateDailyCheckinPayload = {
  userId: string
  date?: Date | string
  checkinId?: string
  expectedQuestions?: Prisma.JsonValue
  /** Compatibility with regeneration jobs queued before question snapshots. */
  expectedUpdatedAt?: string
  source?: DailyCheckinSource
  force?: boolean
}

/**
 * Triggers a daily check-in generation if one doesn't exist for the user's current day.
 */
export async function triggerDailyCheckinIfNeeded(userId: string) {
  try {
    if (!(await userAllowsAutomaticAi(userId))) {
      return { triggered: false, reason: 'AI permission withdrawn' }
    }

    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)

    const existing = await dailyCheckinRepository.getByDate(userId, today)

    if (existing) {
      return { triggered: false, reason: 'Daily check-in already exists for today' }
    }

    const dateIsoStr =
      today instanceof Date && !isNaN(today.getTime()) ? today.toISOString() : String(today)

    console.log(
      `🤖 [Auto-Analyze] [DailyCheckin] Triggering check-in generation for user ${userId} on ${dateIsoStr}`
    )

    await dispatchTask(
      'generate-daily-checkin',
      {
        userId,
        date: today,
        source: 'auto'
      },
      {
        concurrencyKey: userId,
        tags: [`user:${userId}`, runDayTag(dateIsoStr)]
      }
    )

    await auditLogRepository.log({
      userId,
      action: 'AUTO_GENERATE_CHECKIN',
      resourceType: 'DailyCheckin',
      metadata: { date: dateIsoStr, source: 'webhook' }
    })

    return { triggered: true }
  } catch (error) {
    console.error(`[DailyCheckin] Failed to trigger check-in for user ${userId}:`, error)
    return { triggered: false, error }
  }
}

/**
 * Fetches and formats completed daily check-ins for a given date range.
 * Returns a formatted string suitable for AI prompts.
 */
export async function getCheckinHistoryContext(
  userId: string,
  startDate: Date,
  endDate: Date,
  timezone: string
): Promise<string> {
  const checkins = await dailyCheckinRepository.getHistory(userId, startDate, endDate)

  if (checkins.length === 0) {
    return ''
  }

  return checkins
    .map((c) => {
      const qs = c.questions as any[]
      const answeredQuestions = qs.filter((q) => q.answer)

      if (answeredQuestions.length === 0 && !c.userNotes) return null

      const dateStr = formatDateUTC(c.date, 'yyyy-MM-dd')
      let content = ''

      if (answeredQuestions.length > 0) {
        content += answeredQuestions
          .map(
            (q) => `  * Q: "${q.text}"
    A: ${q.answer}`
          )
          .join('\n')
      }

      if (c.userNotes) {
        if (content) content += '\n'
        content += `  * User Notes: "${c.userNotes}"`
      }

      return `[${dateStr}]
${content}`
    })
    .filter(Boolean)
    .join('\n\n')
}

/**
 * The status of a check-in whose generation gave up. Earlier questions stay completed, as their
 * answers are only read from completed check-ins.
 */
function getUnreplacedStatus(previousQuestions: Prisma.JsonValue) {
  return Array.isArray(previousQuestions) && previousQuestions.length ? 'COMPLETED' : 'FAILED'
}

export async function runGenerateDailyCheckin(
  payload: GenerateDailyCheckinPayload,
  context?: TaskAttemptContext
) {
  const { userId, date } = payload
  let { checkinId } = payload
  const source: DailyCheckinSource = payload.source ?? 'user'

  let previousQuestions: Prisma.JsonValue = []

  // An attempt that ends without a saved check-in takes nothing from the allowance.
  let usageId: string | undefined
  const releaseUsage = async () => {
    if (usageId) await releaseRunUsage({ userId, operation: 'daily_checkin', usageId })
    usageId = undefined
  }

  try {
    // Redis/BullMQ JSON payloads revive Dates as ISO strings.
    const parsedDate = date ? new Date(date) : null
    const today =
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate
        : getUserLocalDate(await getUserTimezone(userId))

    if (!checkinId) {
      const existing = await dailyCheckinRepository.getByDate(userId, today)
      checkinId = existing?.id

      // A second request for the same day: replacing the questions would drop given answers.
      if (existing && !payload.force && !isRetryAttempt(context)) {
        const isHandled =
          existing.status === 'COMPLETED' ||
          (existing.status === 'PROCESSING' &&
            Date.now() - existing.updatedAt.getTime() <= CHECKIN_RUN_LIMIT_MS)
        if (isHandled) return { success: true, skipped: true, reason: 'ALREADY_GENERATED' }
      }
    }

    if (source === 'auto' && !(await userAllowsAutomaticAi(userId))) {
      // A first attempt has written nothing yet; a retry left its row in progress.
      if (checkinId && isRetryAttempt(context)) {
        await dailyCheckinRepository.updateIfStatus(checkinId, getOwnedAnalysisStatuses(context), {
          status: 'FAILED'
        })
      }
      return { success: true, skipped: true, reason: 'AI_PERMISSION_WITHDRAWN' }
    }

    // The questions this run replaces. Once they differ, someone else has written the row.
    if (checkinId) {
      if (
        isRetryAttempt(context) &&
        !(await dailyCheckinRepository.updateIfStatus(
          checkinId,
          getOwnedAnalysisStatuses(context),
          { status: 'PROCESSING' }
        ))
      ) {
        return SUPERSEDED_RUN_RESULT
      }
      const expected =
        payload.expectedQuestions ??
        (payload.expectedUpdatedAt ? new Date(payload.expectedUpdatedAt) : null)
      const claimed = isRetryAttempt(context)
        ? await dailyCheckinRepository.findById(checkinId)
        : expected
          ? await dailyCheckinRepository.claimRegeneration(checkinId, expected)
          : await dailyCheckinRepository.update(checkinId, { status: 'PROCESSING' })
      if ((isRetryAttempt(context) || expected) && claimed?.status !== 'PROCESSING') {
        return SUPERSEDED_RUN_RESULT
      }
      previousQuestions = claimed?.questions ?? []
    } else {
      const newCheckin = await dailyCheckinRepository.create({
        user: { connect: { id: userId } },
        date: today,
        questions: [],
        status: 'PROCESSING'
      })
      checkinId = newCheckin.id
    }

    if (source !== 'auto') {
      try {
        await checkQuota(userId, 'daily_checkin')
      } catch (quotaError: any) {
        if (quotaError.statusCode === 429) {
          if (checkinId) {
            await dailyCheckinRepository.updateIfStatus(
              checkinId,
              ANALYSIS_RESULT_STATUSES,
              {
                status: getUnreplacedStatus(previousQuestions)
              },
              previousQuestions
            )
          }
          return { success: false, reason: 'QUOTA_EXCEEDED' }
        }
        throw quotaError
      }
    }

    const aiSettings = await getUserAiSettings(userId)
    const userTimezone = await getUserTimezone(userId)
    const endOfCheckinDay = getEndOfLocalDateUTC(userTimezone, formatDateUTC(today))

    const [
      markedDone,
      todayMetric,
      recentWorkouts,
      user,
      athleteProfile,
      rawActiveGoals,
      pastCheckins,
      futureWorkouts,
      planOfDay,
      upcomingEvents,
      calendarNotes,
      journeyEvents,
      completedFitness,
      openWorkouts
    ] = await Promise.all([
      prisma.plannedWorkout.findMany({
        where: { userId, date: today, ...OPEN_PLANNED_WORKOUT_WHERE, completed: true },
        select: { title: true }
      }),

      wellnessRepository.getByDate(userId, today),

      workoutRepository.getForUser(userId, {
        startDate: getStartOfDaysAgoUTC(userTimezone, 13, endOfCheckinDay),
        endDate: endOfCheckinDay,
        orderBy: { date: 'desc' },
        limit: 5,
        select: { date: true, title: true, type: true, ...WORKOUT_LOAD_SELECT },
        includeDuplicates: false
      }),

      prisma.user.findUnique({
        where: { id: userId },
        select: {
          ftp: true,
          weightUnits: true,
          height: true,
          heightUnits: true,
          timezone: true,
          maxHr: true,
          lthr: true,
          dob: true,
          sex: true,
          language: true
        }
      }),

      prisma.report.findFirst({
        where: {
          userId,
          type: 'ATHLETE_PROFILE',
          status: 'COMPLETED'
        },
        orderBy: { createdAt: 'desc' },
        select: { analysisJson: true, createdAt: true }
      }),

      prisma.goal.findMany({
        where: { userId, status: 'ACTIVE' },
        orderBy: [{ targetDate: 'asc' }, { createdAt: 'desc' }],
        select: {
          title: true,
          type: true,
          targetDate: true,
          eventDate: true,
          priority: true,
          events: { where: { userId }, select: { date: true, endDate: true } }
        }
      }),

      // Check-ins are stored by calendar day, so the bounds are days, not instants.
      getCheckinHistoryContext(
        userId,
        new Date(today.getTime() - 7 * 24 * 60 * 60 * 1000),
        new Date(today.getTime() - 24 * 60 * 60 * 1000),
        userTimezone
      ),

      prisma.plannedWorkout.findMany({
        where: {
          userId,
          date: {
            gt: today,
            lte: new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000)
          },
          // A session already done or skipped adds no load any more.
          ...OPEN_PLANNED_WORKOUT_WHERE
        },
        select: { date: true, tss: true, type: true, durationSec: true },
        orderBy: { date: 'asc' }
      }),

      readPlanOfDay(userId, today),

      prisma.event.findMany({
        where: {
          userId,
          ...notEndedEventWhere(today),
          date: { lte: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) }
        },
        orderBy: { date: 'asc' }
      }),

      prisma.calendarNote.findMany({
        where: {
          userId,
          AND: [
            { startDate: { lte: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000) } },
            {
              OR: [{ endDate: null }, { endDate: { gte: today } }]
            }
          ]
        },
        orderBy: { startDate: 'asc' },
        select: {
          id: true,
          title: true,
          description: true,
          category: true,
          startDate: true,
          endDate: true,
          source: true,
          rawJson: true
        }
      }),

      prisma.athleteJourneyEvent.findMany({
        where: {
          userId,
          timestamp: {
            gte: new Date(Date.now() - 14 * 24 * 60 * 60 * 1000)
          }
        },
        orderBy: { timestamp: 'desc' },
        take: 10
      }),

      getCurrentFitnessSummary(userId, undefined, {
        timezone: userTimezone,
        adjustForTodayUncompletedPlannedTSS: true
      }),

      prisma.plannedWorkout.findMany({
        where: { userId, date: today, ...OPEN_PLANNED_WORKOUT_WHERE },
        orderBy: [{ startTime: 'asc' }, { createdAt: 'asc' }],
        select: { title: true, description: true, tss: true, durationSec: true, type: true }
      })
    ])

    const activeGoals = filterGoalsForContext(rawActiveGoals, userTimezone, today)
    const activeNotes = calendarNotes.filter((note) => {
      if (note.startDate > today) return false
      // A note without an end is about its own day only, as in the calendar.
      return (getCalendarNoteDisplayEndDate(note) ?? note.startDate) >= today
    })

    // The projection starts after today, so it counts today's completed and open workouts.
    const futureLoads = futureWorkouts.map((w) => ({ date: w.date, tss: plannedTss(w) }))
    const races = await loadRaceLoads(
      userId,
      today,
      new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000),
      userTimezone,
      futureLoads
    )
    const endOfToday = addOpenLoad(completedFitness, [
      ...openWorkouts.map((w) => ({ tss: plannedTss(w) })),
      ...races.workloads.filter((race) => race.date.getTime() === today.getTime())
    ])
    // Without any history the zeros are placeholders, not a fitness to project from.
    const projectedMetrics =
      completedFitness.day === null
        ? []
        : calculateProjectedPMC(
            new Date(today.getTime() + 24 * 60 * 60 * 1000),
            new Date(today.getTime() + 7 * 24 * 60 * 60 * 1000),
            endOfToday.ctl,
            endOfToday.atl,
            [...futureLoads, ...races.workloads]
          )

    let prompt = `You are Coach Watts generating a Daily Check-in for an athlete.

ATHLETE CONTEXT:
${formatAthleteIdentity(aiSettings)}
- Persona: ${aiSettings.aiPersona}
- Language: ${user?.language || 'English'}
- User Timezone: ${userTimezone}
`

    if (user?.dob) prompt += `- Age: ${calculateAge(user.dob, userTimezone)}\n`
    if (user?.sex) prompt += `- Sex: ${user.sex}\n`
    const weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value
    if (weight) prompt += `- Weight: ${formatPromptWeight(weight, user?.weightUnits)}\n`
    if (user?.height) prompt += `- Height: ${formatPromptHeight(user.height, user.heightUnits)}\n`
    if (user?.ftp) prompt += `- FTP: ${user.ftp} W\n`

    if (athleteProfile?.analysisJson) {
      const profile = athleteProfile.analysisJson as any
      const summary =
        profile?.planning_context?.current_focus ||
        profile?.training_characteristics?.training_style ||
        profile?.summary
      if (summary) {
        prompt += `\nATHLETE PROFILE SUMMARY:\n${summary}\n`
      }
    }

    if (activeGoals.length > 0) {
      prompt += `\nACTIVE ATHLETE GOALS:\n`
      activeGoals.forEach((g) => {
        const targetStr = g.targetDate
          ? formatStoredDay(g.targetDate, userTimezone)
          : 'No target date'
        prompt += `- [${g.type}] ${g.title} (Target: ${targetStr})\n`
      })
    }

    if (activeNotes.length > 0) {
      prompt += `\nACTIVE CALENDAR NOTES / CONTEXT:\n`
      activeNotes.forEach((n) => {
        const noteDateStr = formatDateUTC(n.startDate, 'yyyy-MM-dd')
        const displayEnd = getCalendarNoteDisplayEndDate(n)
        const noteEndDateStr = displayEnd ? formatDateUTC(displayEnd, 'yyyy-MM-dd') : noteDateStr
        const rangeStr =
          noteDateStr === noteEndDateStr ? noteDateStr : `${noteDateStr} to ${noteEndDateStr}`
        prompt += `- [${n.category}] ${n.title} (${rangeStr}): ${n.description || 'No details'}\n`
      })
    }

    if (journeyEvents.length > 0) {
      prompt += `\nRECENT JOURNEY EVENTS & INJURY/ILLNESS LOGS:\n`
      journeyEvents.forEach((e) => {
        const dateStr = formatUserDate(e.timestamp, userTimezone, 'yyyy-MM-dd')
        prompt += `- [${dateStr}] [${journeyEventKind(e)}] ${e.eventType} (Severity: ${e.severity}/10): ${e.description || 'No details'}\n`
      })
    }

    prompt += `\nRECOVERY & WELLNESS (TODAY):
`
    if (todayMetric) {
      if (todayMetric.sleepScore) prompt += `- Sleep Score: ${todayMetric.sleepScore}/100\n`
      const hours = recordedSleepHours(todayMetric)
      if (hours != null) prompt += `- Sleep Duration: ${hours} hours\n`
      if (todayMetric.hrv) prompt += `- HRV: ${todayMetric.hrv} ms\n`
      if (todayMetric.readiness != null) {
        const origin = {
          ...todayMetric,
          readinessScale: await getReadinessScale(userId)
        }
        prompt += `- Readiness Score: ${formatReadiness(todayMetric.readiness, origin)}\n`
      }
      if (todayMetric.soreness)
        prompt += `- Muscle Soreness: ${getSorenessLabel(todayMetric.soreness)}\n`
      if (todayMetric.fatigue) prompt += `- Fatigue: ${getFatigueLabel(todayMetric.fatigue)}\n`
      if (todayMetric.stress)
        prompt += `- Stress: ${getStressLabel(getCanonicalWellnessStress(todayMetric))}\n`
      if (todayMetric.mood) prompt += `- Mood: ${getMoodLabel(todayMetric.mood)}\n`
    } else {
      prompt += `- No wellness metrics logged yet today.\n`
    }

    for (const { title } of markedDone) {
      prompt += `\nCOMPLETED TODAY (marked done without a recording): ${title}\n`
    }
    for (const plannedWorkout of openWorkouts) {
      prompt += `\nPLANNED WORKOUT FOR TODAY:\n`
      prompt += `- Title: ${plannedWorkout.title}\n`
      prompt += `- Type: ${plannedWorkout.type}\n`
      if (plannedWorkout.description) prompt += `- Description: ${plannedWorkout.description}\n`
    }

    const currentPlan = planOfDay.endedOn ? null : planOfDay.plan
    const planNotes = describePlanOfDay(planOfDay, userTimezone, today)
    if (currentPlan) {
      prompt += `\nACTIVE TRAINING PLAN:\n- Name: ${currentPlan.name || 'Untitled'}\n`
      if (currentPlan.blocks?.length) {
        prompt += `- Blocks: ${currentPlan.blocks.map((b) => `${b.name} (${b.type})`).join(', ')}\n`
      }
    }
    if (planNotes.length > 0) prompt += `${planNotes.join(' ')}\n`

    if (upcomingEvents.length > 0) {
      prompt += `\nUPCOMING EVENTS:\n`
      upcomingEvents.forEach((e) => {
        prompt += `- ${describeEventDates(e)}: ${e.title}${e.type ? ` [${e.type}]` : ''}\n`
      })
    }

    if (pastCheckins) {
      prompt += `\nRECENT CHECK-IN HISTORY (PAST 7 DAYS):\n${pastCheckins}\n`
    }

    if (recentWorkouts.length > 0) {
      prompt += `\nRECENT COMPLETED WORKOUTS:\n`
      recentWorkouts.forEach((w) => {
        prompt += `- ${formatUserDate(w.date, userTimezone, 'yyyy-MM-dd')}: ${w.title || w.type} (${formatStressScore(w) ?? 'TSS n/a'})\n`
      })
    }

    if (projectedMetrics.length > 0) {
      const last = projectedMetrics[projectedMetrics.length - 1]!
      prompt += `\nPROJECTED FITNESS (7d): CTL ${Math.round(last.ctl)}, ATL ${Math.round(last.atl)}, TSB ${Math.round(last.tsb)}\n${describeUnknownRaceLoads(races.unknown)}\n`
    }

    prompt += `
${ATHLETE_AUTONOMY_PROMPT_BLOCK}${HEALTH_SAFETY_RULES}

${buildCalendarSourceOfTruthPrompt(openWorkouts)}

Generate 3 to 5 YES/NO questions to assess athlete readiness.`

    const analysis = await generateStructuredAnalysis<CheckinAnalysis>(
      prompt,
      checkinSchema,
      aiSettings.aiModelPreference,
      {
        userId,
        operation: 'daily_checkin',
        entityType: 'DailyCheckin',
        entityId: checkinId,
        counted: source !== 'auto',
        onUsageLogged: (id) => {
          if (source !== 'auto') usageId = id
        }
      }
    )

    // A check-in without questions can't be answered. Failed, it can be asked for again.
    // Answers are stored by question id, so the model does not choose them. Each generation has its
    // own ids, so that an answer to a replaced question fits none of the new ones.
    const generation = randomUUID().slice(0, 8)
    const questions = (analysis.questions?.filter((question) => question?.text?.trim()) ?? []).map(
      (question, index) => ({ ...question, id: `q${index + 1}-${generation}` })
    )
    if (!questions.length) throw new Error('The check-in came back without questions')

    const saved = await dailyCheckinRepository.updateIfStatus(
      checkinId,
      ANALYSIS_RESULT_STATUSES,
      {
        questions,
        openingRemark: analysis.openingRemark,
        status: 'COMPLETED',
        modelVersion: aiSettings.aiModelPreference
      },
      previousQuestions
    )

    // Deleted, or completed and possibly answered since this run started.
    if (!saved) {
      await releaseUsage()
      return { success: true, skipped: true }
    }
    usageId = undefined

    return {
      success: true,
      questions
    }
  } catch (error: any) {
    await releaseUsage()
    if (checkinId) {
      // Reading today's check-in can meanwhile have marked this run as failed, or shown the
      // previous questions again.
      const status = getFailedAttemptStatus(error, context)
      await dailyCheckinRepository.updateIfStatus(
        checkinId,
        [...new Set([...getOwnedAnalysisStatuses(context), ...ANALYSIS_RESULT_STATUSES])],
        { status: status === 'FAILED' ? getUnreplacedStatus(previousQuestions) : status },
        previousQuestions
      )
    }
    throw error
  }
}

// Automatically register task handler for Redis worker execution
registerTaskHandler('generate-daily-checkin', runGenerateDailyCheckin)
