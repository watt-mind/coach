import { HEALTH_SAFETY_RULES } from '../server/utils/coach-safety'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { logger, task } from '@trigger.dev/sdk/v3'
import {
  generateStructuredAnalysis,
  buildWorkoutSummary,
  buildMetricsSummary
} from '../server/utils/gemini'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { userReportsQueue } from './queues'
import {
  getUserTimezone,
  getUserLocalDate,
  getStartOfDaysAgoUTC,
  getEndOfDayUTC,
  formatUserDate,
  formatDateUTC,
  calculateAge,
  daysUntilStoredDay
} from '../server/utils/date'
import { getUserAiSettings } from '../server/utils/ai-user-settings'
import { filterGoalsForContext } from '../server/utils/goal-context'
import { describeGoalProgress } from '../server/utils/goal-target'
import { loadGoalWeek } from '../server/utils/goal-live-values'
import { describeGoalRaces, goalRaces } from '../server/utils/event-schedule'
import {
  formatPromptWeight,
  formatPromptHeight,
  formatPromptDistance
} from '../server/utils/ai-prompt-format'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'
import {
  buildReportAnalysisSchema,
  REPORT_SCORE_SCALE_TEXT
} from '../server/utils/services/report-analysis-schema'
import { withRecordFigures } from '../server/utils/report-records'
import { BACKGROUND_AI_RETRY, isRetryAttempt } from '../server/utils/task-retry'
import {
  assertReportHasContent,
  getFailedAttemptStatus,
  SUPERSEDED_RUN_RESULT
} from '../server/utils/analysis-run'
import { releaseReportUsage } from '../server/utils/quotas/run-usage'
import { allowsAutomaticAi } from '../server/utils/ai-consent'
import { coachNotice } from '../server/utils/coach-notices'
import { sendExpoPushToUser } from '../server/utils/expo-push'
import { createUserNotification } from '../server/utils/notifications'
import { getReadinessScale } from '../server/utils/readiness-scale'
import { loadWeekPlan, withoutConsistencyScore } from '../server/utils/report-schedule'

/**
 * Analysis schema for structured JSON output.
 *
 * Built from the shared report builder so the section-status vocabulary and the
 * score bounds come from `ANALYSIS_SECTION_STATUSES` / `ANALYSIS_SCORE_MIN|MAX`
 * rather than from a literal that can drift from the prompt below (CW-425).
 * Only this report's copy is declared here.
 */
export const weeklyReportAnalysisSchema = buildReportAnalysisSchema({
  sectionTitleDescription: 'Section title (e.g., Training Load Analysis, Recovery Trends)',
  forbidParagraphBlocks: true,
  scores: {
    description: `Period performance scores on ${REPORT_SCORE_SCALE_TEXT} for tracking over time, with detailed explanations`,
    required: true,
    explanations: {
      overall:
        'Detailed explanation of overall assessment: key highlights from the period, major achievements or concerns, and 2-3 specific actions for next period',
      training_load:
        'Training load analysis: TSS trends, load appropriateness, fatigue vs fitness balance, and specific recommendations for load management',
      recovery:
        'Recovery analysis: HRV trends, sleep quality observations, recovery adequacy relative to training load, and specific recovery optimization strategies',
      progress:
        'Progress assessment: performance trends, adaptation signals, whether training is effective, and recommendations for continued progress',
      consistency:
        'Consistency analysis: adherence patterns, missed sessions analysis, consistency relative to plan, and strategies to improve adherence'
    }
  },
  metricsSummaryDescription: 'Key metrics across the period'
})

/** Between the ends of two weeks that follow each other, also after a flight around the world. */
const MAX_WEEK_GAP_MS = 2 * 24 * 60 * 60 * 1000

/**
 * Activities from before this period, of the week of the last automatic report, that this report did
 * not have. That week was counted in the time zone of its time, which can end before or after this
 * one begins.
 */
async function loadLateWorkouts(userId: string, reportId: string, periodStart: Date) {
  const previous = await prisma.report.findFirst({
    where: {
      userId,
      id: { not: reportId },
      type: 'WEEKLY_ANALYSIS',
      status: 'COMPLETED',
      dateRangeStart: { lt: periodStart },
      dateRangeEnd: {
        gte: new Date(periodStart.getTime() - MAX_WEEK_GAP_MS),
        lt: new Date(periodStart.getTime() + MAX_WEEK_GAP_MS)
      },
      // Only an automatic report says where its data ends. A requested one can be newer than it.
      analysisJson: { path: ['data_cutoff'], string_contains: 'T' }
    },
    orderBy: { createdAt: 'desc' },
    select: {
      analysisJson: true,
      dateRangeStart: true,
      workouts: { select: { workoutId: true, workout: { select: { duplicateOf: true } } } }
    }
  })
  if (!previous) return []
  // A merge since then may have kept another recording of a session it had.
  const known = new Set(
    previous.workouts.flatMap(({ workoutId, workout }) => [workoutId, workout.duplicateOf])
  )
  const found = await workoutRepository.getForUser(userId, {
    startDate: previous.dateRangeStart,
    endDate: new Date(periodStart.getTime() - 1),
    orderBy: { date: 'asc' },
    includeDuplicates: false,
    // Others were hidden or had another date then.
    where: { createdAt: { gte: new Date((previous.analysisJson as any).data_cutoff) } }
  })
  return found.filter(({ id }) => !known.has(id))
}

/** The athlete may have turned it off, or withdrawn the consent, while the run was waiting. */
async function wantsWeeklySummary(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { aiWeeklySummaryEnabled: true, aiConsentGranted: true }
  })
  return Boolean(user?.aiWeeklySummaryEnabled) && allowsAutomaticAi(user)
}

async function announceSummary(userId: string, reportId: string, language?: string | null) {
  try {
    const { title, message } = coachNotice(language, { kind: 'weekly' })
    const notification = await createUserNotification(userId, {
      title,
      message,
      icon: 'i-ph-calendar-check-bold',
      link: `/report/${reportId}`
    })
    await sendExpoPushToUser(userId, {
      title,
      body: message,
      type: 'COACH_MESSAGE',
      // The mobile app has no page for a report yet.
      path: '/notifications',
      notificationId: notification.id
    })
  } catch (error) {
    // The report is there; another attempt would only pay for it again.
    logger.error('Weekly summary could not be announced', { userId, reportId, error })
  }
}

export const generateWeeklyReportTask = task({
  id: 'generate-weekly-report',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 600, // 10 minutes for AI processing
  queue: userReportsQueue,
  run: async (
    /**
     * `automatic`: started by weekly-summary.ts, not by the athlete. `timezone`: the one the week
     * is counted in, which the athlete may have left since.
     */
    payload: { userId: string; reportId: string; automatic?: boolean; timezone?: string },
    context
  ) => {
    const { userId, reportId, automatic = false } = payload

    logger.log('Starting weekly report generation', { userId, reportId })

    if (automatic && !(await wantsWeeklySummary(userId))) {
      await prisma.report.deleteMany({ where: { id: reportId, status: { not: 'COMPLETED' } } })
      return { success: true, skipped: true, reason: 'TURNED_OFF' }
    }

    const report = await prisma.report.findUnique({
      where: { id: reportId },
      select: { dateRangeEnd: true, updatedAt: true }
    })
    if (!report) return SUPERSEDED_RUN_RESULT

    // A worker can resume while its replacement is still processing the same report.
    const retry = isRetryAttempt(context)
    const updatedAt = new Date(Math.max(Date.now(), report.updatedAt.getTime() + 1))
    const claim = await prisma.report.updateMany({
      where: {
        id: reportId,
        updatedAt: report.updatedAt,
        status: retry ? { not: 'COMPLETED' } : { in: ['PENDING', 'QUEUED'] }
      },
      data: { status: 'PROCESSING', updatedAt }
    })
    if (!claim.count) return SUPERSEDED_RUN_RESULT
    const owned = { id: reportId, status: 'PROCESSING', updatedAt }
    if (retry) await releaseReportUsage(reportId)

    try {
      const timezone = payload.timezone ?? (await getUserTimezone(userId))
      const requestedAt = report.dateRangeEnd
      const startDate = getStartOfDaysAgoUTC(timezone, 6, requestedAt)
      const endDate = getEndOfDayUTC(timezone, requestedAt)
      // Wellness is stored per day, at UTC midnight
      const today = getUserLocalDate(timezone, requestedAt)
      const firstDay = new Date(today)
      firstDay.setUTCDate(firstDay.getUTCDate() - 6)

      logger.log('Fetching data', { startDate, endDate, timezone })

      // Fetch data (excluding duplicate workouts)
      const readAt = new Date()
      const [workouts, metrics, user, rawActiveGoals] = await Promise.all([
        workoutRepository.getForUser(userId, {
          startDate,
          endDate,
          orderBy: { date: 'asc' },
          includeDuplicates: false
        }),
        wellnessRepository.getForUser(userId, {
          startDate: firstDay,
          endDate: today,
          orderBy: { date: 'asc' }
        }),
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
            language: true,
            uiLanguage: true,
            distanceUnits: true,
            temperatureUnits: true
          }
        }),
        prisma.goal.findMany({
          where: {
            userId,
            status: 'ACTIVE'
          },
          include: { events: goalRaces(userId) }
        })
      ])
      const activeGoals = filterGoalsForContext(rawActiveGoals, timezone, endDate)

      logger.log('Data fetched', {
        workoutsCount: workouts.length,
        metricsCount: metrics.length,
        activeGoals: activeGoals.length
      })

      if (workouts.length === 0) {
        logger.warn('No workout data available for analysis', { userId, startDate })

        // Nobody asked for an automatic report, so it leaves no failed one behind.
        const result = automatic
          ? await prisma.report.deleteMany({ where: owned })
          : await prisma.report.updateMany({ where: owned, data: { status: 'FAILED' } })
        if (!result.count) return SUPERSEDED_RUN_RESULT

        return {
          success: false,
          reason: 'No workout data available for analysis'
        }
      }

      const { hasPlan, text: planText } = await loadWeekPlan(userId, timezone, requestedAt)

      // An automatic report is mostly written before the week is over
      const dataCutoff = automatic && readAt < endDate ? readAt : null
      const lateWorkouts = automatic ? await loadLateWorkouts(userId, reportId, startDate) : []

      const aiSettings = await getUserAiSettings(userId)
      const readinessScale = await getReadinessScale(userId)
      logger.log('Using AI settings', {
        model: aiSettings.aiModelPreference,
        persona: aiSettings.aiPersona
      })

      const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId, {
        weight: user?.weight,
        weightSourceMode: user?.weightSourceMode,
        weightUnits: user?.weightUnits
      })

      // Build goals context
      let goalsContext = ''
      const liveValues = {
        weight: effectiveWeight.value,
        ftp: user?.ftp,
        week: await loadGoalWeek(userId, activeGoals, timezone, requestedAt)
      }
      if (activeGoals.length > 0) {
        goalsContext = `

CURRENT GOALS (for context):
${activeGoals
  .map((g) => {
    // Counted from the day of the report, like its data.
    const daysTo = (date: Date | null) =>
      date ? daysUntilStoredDay(new Date(date), timezone, requestedAt) : null
    const daysToTarget = daysTo(g.targetDate)
    const daysToEvent = daysTo(g.eventDate)

    let goalInfo = `- [${g.priority}] ${g.title} (${g.type})`
    if (g.description) goalInfo += ` - ${g.description}`
    if (g.metric && g.targetValue) {
      goalInfo += ` | Target: ${g.metric} = ${g.targetValue}`
      goalInfo += describeGoalProgress(g, liveValues)
    }
    if (daysToTarget !== null) goalInfo += ` | ${daysToTarget} days to target`
    if (daysToEvent !== null) goalInfo += ` | Event in ${daysToEvent} days`
    goalInfo += describeGoalRaces(g, ' | ', timezone)

    return goalInfo
  })
  .join('\n')}
`
      }

      // Build prompt for structured analysis
      const prompt = `You are a **${aiSettings.aiPersona}** expert endurance coach analyzing the previous week of training data (last 7 days).
Adapt your analysis tone and style to match your persona.
Preferred Language: ${user?.language || 'English'} (CRITICAL: ALL analysis, summaries, and recommendations MUST be written in this language)

USER PROFILE:
${formatAthleteIdentity(aiSettings)}
- FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(effectiveWeight.value, user?.weightUnits)}
- Height: ${formatPromptHeight(user?.height, user?.heightUnits)}
- Max HR: ${user?.maxHr || 'Unknown'} bpm
- W/kg: ${user?.ftp && effectiveWeight.value ? (user.ftp / effectiveWeight.value).toFixed(2) : 'Unknown'}

WORKOUTS (Last 7 days):
${buildWorkoutSummary(workouts, timezone, user?.distanceUnits, user?.temperatureUnits)}

${planText}
${dataCutoff ? `DATA CUT-OFF: ${formatUserDate(dataCutoff, timezone, 'EEEE yyyy-MM-dd HH:mm')}. Later activities are not in this data, so do not call a session of that day missed.\n` : ''}${lateWorkouts.length ? `\nDONE BEFORE THIS PERIOD, BUT ADDED AFTER LAST WEEK'S REPORT WAS WRITTEN (mention these; not part of this week's totals):\n${buildWorkoutSummary(lateWorkouts, timezone, user?.distanceUnits, user?.temperatureUnits)}\n` : ''}
DAILY METRICS (Recovery & Sleep):
${metrics.length > 0 ? buildMetricsSummary(metrics, undefined, readinessScale) : 'No recovery data available'}
${goalsContext}
${HEALTH_SAFETY_RULES}
ANALYSIS INSTRUCTIONS:
Create a comprehensive weekly training analysis with these sections:

1. **Training Load Analysis**: Analyze TSS distribution, intensity balance (easy/moderate/hard), and training load trends
2. **Recovery Trends**: Evaluate HRV patterns, sleep quality, and recovery adequacy relative to training stress
3. **Power Progression**: Assess improvements or regressions in power metrics and performance indicators
4. **Fatigue & Form**: Analyze training stress balance (CTL/ATL), freshness, and readiness

For each section:
- Provide a status assessment (excellent/good/moderate/needs_improvement/poor)
- List 3-5 specific, data-driven analysis points (each as a separate bullet, 1-2 sentences max)
- Reference actual numbers and metrics from the data
${activeGoals.length > 0 ? '- Consider progress toward active goals where relevant' : ''}

Then provide 3-5 prioritized recommendations with specific actions${activeGoals.length > 0 ? ' (including goal-related recommendations if applicable)' : ''}.

Finally, provide **Performance Scores** (1-10 scale for tracking progress over time):
- **Overall**: Holistic assessment of the training period quality
- **Training Load**: How well was training load managed and distributed?
- **Recovery**: Were recovery and adaptation adequate for the training stress?
- **Progress**: Evidence of improvement and positive adaptation
${hasPlan ? '- **Consistency**: Training consistency and adherence to plan\n' : ''}
Scoring Guidelines:
- 9-10: Exceptional period, elite-level execution
- 7-8: Strong period with minor areas to improve
- 5-6: Adequate but room for improvement
- 3-4: Needs work, several issues to address
- 1-2: Poor period, significant problems

Maintain your **${aiSettings.aiPersona}** persona throughout. Be specific with numbers. Scores should realistically reflect the period's quality.`

      logger.log(`Generating structured report with Gemini (${aiSettings.aiModelPreference})`)

      // Generate structured analysis
      const analysisJson = await generateStructuredAnalysis<any>(
        prompt,
        hasPlan ? weeklyReportAnalysisSchema : withoutConsistencyScore(weeklyReportAnalysisSchema),
        aiSettings.aiModelPreference,
        {
          userId,
          operation: 'weekly_report_generation',
          // The athlete's own allowance is for the reports they ask for.
          ...(automatic && { usageOperation: 'automatic_weekly_report' }),
          entityType: 'Report',
          entityId: reportId
        }
      )
      assertReportHasContent(analysisJson, weeklyReportAnalysisSchema)

      logger.log('Structured report generated successfully')
      if (!hasPlan && analysisJson.scores) {
        delete analysisJson.scores.consistency
        delete analysisJson.scores.consistency_explanation
      }

      // Also after a delayed run: the next one takes up what came in after the data was read
      if (automatic) analysisJson.data_cutoff = readAt.toISOString()

      // Save report with JSON structure, scores, and link workouts
      const saved = await prisma.$transaction(async (tx) => {
        const { count } = await tx.report.updateMany({
          where: owned,
          data: {
            status: 'COMPLETED',
            analysisJson: withRecordFigures(analysisJson, { workouts, timezone }) as any,
            modelVersion: aiSettings.aiModelPreference,
            dateRangeStart: startDate,
            dateRangeEnd: endDate,
            // Store scores for easy querying and tracking
            overallScore: analysisJson.scores?.overall ?? null,
            trainingLoadScore: analysisJson.scores?.training_load ?? null,
            recoveryScore: analysisJson.scores?.recovery ?? null,
            progressScore: analysisJson.scores?.progress ?? null,
            consistencyScore: analysisJson.scores?.consistency ?? null,
            // Store explanations for user guidance
            trainingLoadExplanation: analysisJson.scores?.training_load_explanation ?? null,
            recoveryBalanceExplanation: analysisJson.scores?.recovery_explanation ?? null,
            progressTrendExplanation: analysisJson.scores?.progress_explanation ?? null,
            adaptationReadinessExplanation: analysisJson.scores?.consistency_explanation ?? null,
            injuryRiskExplanation: analysisJson.scores?.overall_explanation ?? null
          }
        })

        if (!count) return false

        // Link the workouts to the report
        await tx.reportWorkout.createMany({
          data: workouts.map((workout) => ({
            reportId,
            workoutId: workout.id
          }))
        })
        return true
      })
      if (!saved) return SUPERSEDED_RUN_RESULT

      logger.log('Report saved to database with workout links', {
        workoutsLinked: workouts.length
      })

      if (automatic) await announceSummary(userId, reportId, user?.uiLanguage)

      return {
        success: true,
        reportId,
        userId
      }
    } catch (error) {
      const status = getFailedAttemptStatus(error, context)
      const result =
        automatic && status === 'FAILED'
          ? await prisma.report.deleteMany({ where: owned })
          : await prisma.report.updateMany({ where: owned, data: { status } })
      if (!result.count) return SUPERSEDED_RUN_RESULT
      if (!automatic || status !== 'FAILED') await releaseReportUsage(reportId)
      logger.error('Error generating report', { error })
      throw error
    }
  }
})
