import { describeIntakeLevel } from '../server/utils/nutrition/intake-level'
import { loadDietaryRestrictions } from '../server/utils/nutrition/dietary-restrictions'
import { HEALTH_SAFETY_RULES, NUTRITION_SAFETY_RULES } from '../server/utils/coach-safety'
import { knownIntake, LOGGED_FOOD_WHERE } from '../shared/nutrition-intake'
import { reportActivityTypes } from '../app/utils/activity-types'
import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { AbortTaskRunError, logger, task } from '@trigger.dev/sdk/v3'
import {
  generateStructuredAnalysis,
  buildWorkoutSummary,
  buildMetricsSummary
} from '../server/utils/gemini'
import { correctWorkoutLoads } from '../server/utils/training-stress'
import { prisma } from '../server/utils/db'
import { workoutRepository } from '../server/utils/repositories/workoutRepository'
import { nutritionRepository } from '../server/utils/repositories/nutritionRepository'
import { wellnessRepository } from '../server/utils/repositories/wellnessRepository'
import { userReportsQueue } from './queues'
import {
  formatDateUTC,
  getEndOfLocalDateUTC,
  getStartOfLocalDateUTC,
  getUserLocalDate,
  getUserTimezone
} from '../server/utils/date'
import {
  formatPromptWeight,
  formatPromptHeight,
  formatPromptDistance
} from '../server/utils/ai-prompt-format'
import {
  buildReportAnalysisSchema,
  REPORT_SCORE_SCALE_TEXT
} from '../server/utils/services/report-analysis-schema'
import { withRecordFigures } from '../server/utils/report-records'
import { BACKGROUND_AI_RETRY } from '../server/utils/task-retry'
import {
  assertReportHasContent,
  failReportAttempt,
  startReportAttempt,
  SUPERSEDED_RUN_RESULT
} from '../server/utils/analysis-run'
import { checkQuota, isQuotaExceededError } from '../server/utils/quotas/engine'
import { reportDayRange } from '../server/utils/report-data'
import { getReadinessScale } from '../server/utils/readiness-scale'
import { bodyMetricResolver } from '../server/utils/services/bodyMetricResolver'

/**
 * Analysis schema for structured JSON output.
 *
 * Built from the shared report builder so the section-status vocabulary and the
 * score bounds come from `ANALYSIS_SECTION_STATUSES` / `ANALYSIS_SCORE_MIN|MAX`
 * rather than from a literal that can drift from the prompt below (CW-425).
 *
 * `scores.required` is false here on purpose: a custom report scoped to
 * nutrition only asks for no performance scores (see `buildAnalysisPrompt`,
 * which emits the "Include Performance Scores" block only when workout data is
 * in range), so neither the individual scores nor the `scores` object itself
 * may be mandatory.
 */
export const customReportAnalysisSchema = buildReportAnalysisSchema({
  sectionTitleDescription: 'Section title',
  forbidParagraphBlocks: false,
  scores: {
    description: `Performance scores on ${REPORT_SCORE_SCALE_TEXT}`,
    required: false,
    explanations: {
      overall: 'Detailed explanation of overall assessment',
      training_load: 'Training load analysis and recommendations',
      recovery: 'Recovery analysis and optimization strategies',
      progress: 'Progress assessment and recommendations',
      consistency: 'Consistency analysis and improvement strategies'
    }
  },
  metricsSummaryDescription: 'Key metrics across the period',
  extraMetricsSummaryKeys: ['total_calories', 'avg_protein_g', 'avg_carbs_g', 'avg_fat_g']
})

function buildNutritionSummary(nutritionDays: any[]): string {
  if (nutritionDays.length === 0) return 'No nutrition data available'

  return nutritionDays
    .map((day) => {
      const date = formatDateUTC(day.date)
      const amount = (field: 'calories' | 'protein' | 'carbs' | 'fat') => {
        const value = knownIntake(day, field)
        return value === null ? 'N/A' : Math.round(value)
      }
      return `${date}: ${amount('calories')} cal | P: ${amount('protein')}g | C: ${amount('carbs')}g | F: ${amount('fat')}g`
    })
    .join('\n')
}

function buildCustomPrompt(
  config: any,
  workouts: any[],
  nutrition: any[],
  metrics: any[],
  user: any,
  timezone: string,
  readinessScale: string | null,
  restrictions = ''
): string {
  const dataTypeLabel =
    config.dataType === 'workouts'
      ? 'Training'
      : config.dataType === 'nutrition'
        ? 'Nutrition'
        : 'Training & Nutrition'

  let timeframeDesc = ''
  if (config.timeframeType === 'days') {
    timeframeDesc = `last ${config.days} days`
  } else if (config.timeframeType === 'count') {
    const itemType = config.dataType === 'workouts' ? 'workouts' : 'nutrition days'
    timeframeDesc = `last ${config.count} ${itemType}`
  } else if (config.timeframeType === 'range') {
    timeframeDesc = `${config.startDate} to ${config.endDate}`
  } else if (config.timeframeType === 'ytd') {
    timeframeDesc = 'the year to date'
  }

  const focusAreaPrompts: Record<string, string> = {
    performance:
      'Focus heavily on performance trends, power metrics, pace improvements, and competitive readiness.',
    recovery:
      'Emphasize recovery patterns, fatigue management, training stress balance, and readiness optimization.',
    consistency:
      'Analyze training adherence, consistency patterns, missed sessions, and strategies to maintain regular training.',
    nutrition:
      'Deep dive into dietary patterns, macronutrient balance, calorie adequacy, meal timing, and nutrition quality.',
    general: 'Provide a comprehensive, balanced analysis covering all relevant aspects.'
  }

  let prompt = `You are an expert coach analyzing custom ${dataTypeLabel.toLowerCase()} data for ${timeframeDesc}.
Preferred Language: ${user?.language || 'English'} (ALL analysis and text responses MUST be in this language)

USER PROFILE:
${formatAthleteIdentity(user)}
- FTP: ${user?.ftp || 'Unknown'} watts
- Weight: ${formatPromptWeight(user?.weight, user?.weightUnits)}
- Height: ${formatPromptHeight(user?.height, user?.heightUnits)}
- Max HR: ${user?.maxHr || 'Unknown'} bpm
- W/kg: ${user?.ftp && user?.weight ? (user.ftp / user.weight).toFixed(2) : 'Unknown'}
`

  if (config.dataType === 'workouts' || config.dataType === 'both') {
    prompt += `\nWORKOUTS${config.workoutTypes?.length > 0 ? ` (${config.workoutTypes.join(', ')})` : ''}:\n`
    prompt +=
      buildWorkoutSummary(workouts, timezone, user?.distanceUnits, user?.temperatureUnits) + '\n'
  }

  if (config.dataType === 'nutrition' || config.dataType === 'both') {
    prompt += `\nNUTRITION DATA:\n`
    prompt += buildNutritionSummary(nutrition) + '\n'
  }

  if (metrics.length > 0) {
    prompt += `\nDAILY METRICS (Recovery & Sleep):\n`
    prompt += buildMetricsSummary(metrics, undefined, readinessScale) + '\n'
  }

  prompt += `${restrictions}${describeIntakeLevel(nutrition, user?.weight, getUserLocalDate(timezone))}${config.dataType === 'workouts' ? HEALTH_SAFETY_RULES : NUTRITION_SAFETY_RULES}\nANALYSIS FOCUS: ${focusAreaPrompts[config.focusArea] || focusAreaPrompts.general}

Create a comprehensive analysis with:
- Relevant sections based on the data type and focus area (4-6 sections)
- Each section should have a status assessment and 3-5 specific analysis points
- ${config.dataType === 'both' ? 'Analyze the relationship between training and nutrition' : ''}
- Provide 3-5 prioritized, actionable recommendations

${
  config.dataType === 'workouts' || config.dataType === 'both'
    ? `
Include Performance Scores (1-10 scale):
- Overall, Training Load, Recovery, Progress, and Consistency scores
- Each score must include a detailed explanation
`
    : ''
}

Be specific with data and numbers. Provide supportive, actionable feedback.`

  return prompt
}

export const generateCustomReportTask = task({
  id: 'generate-custom-report',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 600, // 10 minutes for AI processing
  queue: userReportsQueue,
  run: async (
    /** `timezone`: the one the athlete had at the request. Older jobs have none. */
    payload: { userId: string; reportId: string; config: any; timezone?: string },
    context
  ) => {
    const { userId, reportId, config } = payload

    logger.log('Starting custom report generation', {
      userId,
      reportId,
      configFields: Object.keys(config ?? {})
    })

    // Update report status
    const attempt = await startReportAttempt(reportId, context)
    if (!attempt) return SUPERSEDED_RUN_RESULT

    try {
      // The request reserved a unit, but a job that waited very long has lost it.
      try {
        await checkQuota(userId, 'custom_report_generation')
      } catch (error) {
        if (!isQuotaExceededError(error)) throw error
        logger.warn('Custom report quota exceeded', { userId, reportId })
        await prisma.report.update({ where: attempt.where, data: { status: 'FAILED' } })
        return { success: false, reportId, userId, reason: 'QUOTA_EXCEEDED' }
      }

      // Fetch user profile
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          ftp: true,
          weight: true,
          weightUnits: true,
          height: true,
          heightUnits: true,
          maxHr: true,
          language: true,
          name: true,
          nickname: true,
          distanceUnits: true,
          temperatureUnits: true
        }
      })

      if (user) user.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value

      // Determine date range from the report
      const report = await prisma.report.findUnique({
        where: { id: reportId },
        select: { dateRangeStart: true, dateRangeEnd: true }
      })

      if (!report) {
        throw new AbortTaskRunError('Report not found')
      }

      // "Last N" reaches back as far as it has to; the stored range then follows the records.
      const isCount = config.timeframeType === 'count' && Boolean(config.count)
      let startDate = report.dateRangeStart
      const endDate = report.dateRangeEnd

      logger.log('Fetching data', { startDate, endDate, dataType: config.dataType })

      const timezone = payload.timezone ?? (await getUserTimezone(userId))

      // Nutrition and wellness are stored per calendar day, workouts by timestamp
      const dayRange = reportDayRange(config, { startDate, endDate }, timezone)

      // Fetch data based on config
      let workouts: any[] = []
      let nutrition: any[] = []
      let metrics: any[] = []

      if (config.dataType === 'nutrition' || config.dataType === 'both') {
        nutrition = await nutritionRepository.getForUser(userId, {
          ...dayRange,
          ...(isCount ? { startDate: undefined, limit: config.count } : {}),
          // Days that only hold planned targets are no record of what was eaten.
          where: LOGGED_FOOD_WHERE,
          orderBy: { date: 'desc' }
        })
      }

      if (config.dataType === 'workouts' || config.dataType === 'both') {
        const where = config.workoutTypes?.length
          ? { type: { in: config.workoutTypes.flatMap(reportActivityTypes) } }
          : undefined
        if (isCount && config.dataType === 'both') {
          // "Last N" counts nutrition days here, and the workouts are the ones of those days.
          const days = nutrition.map((day) => formatDateUTC(day.date))
          if (days.length > 0) {
            const found = await workoutRepository.getForUser(userId, {
              startDate: getStartOfLocalDateUTC(timezone, days.at(-1)!),
              endDate: getEndOfLocalDateUTC(timezone, days[0]!),
              orderBy: { date: 'desc' },
              where
            })
            workouts = found.filter((workout) =>
              days.includes(formatDateUTC(getUserLocalDate(timezone, new Date(workout.date))))
            )
          }
        } else {
          workouts = await workoutRepository.getForUser(userId, {
            startDate: isCount ? undefined : startDate,
            endDate,
            orderBy: { date: 'desc' },
            where,
            limit: isCount ? config.count : undefined
          })
        }
      }

      if (isCount) {
        // The range is shown in the athlete's timezone, so a nutrition day starts where theirs does.
        const oldest = [
          ...workouts.map((workout) => new Date(workout.date).getTime()),
          ...nutrition.map((record) =>
            getStartOfLocalDateUTC(timezone, formatDateUTC(record.date)).getTime()
          )
        ].sort((a, b) => a - b)[0]
        if (oldest !== undefined) {
          startDate = new Date(oldest)
          const days = [
            ...workouts.map((workout) => getUserLocalDate(timezone, new Date(workout.date))),
            ...nutrition.map((record) => new Date(record.date))
          ]
          dayRange.startDate = new Date(Math.min(...days.map((day) => day.getTime())))
        }
      }

      // Always fetch metrics for recovery context
      metrics = await wellnessRepository.getForUser(userId, {
        ...dayRange,
        orderBy: { date: 'desc' }
      })

      logger.log('Data fetched', {
        workoutsCount: workouts.length,
        nutritionCount: nutrition.length,
        metricsCount: metrics.length
      })

      if (workouts.length === 0 && nutrition.length === 0) {
        // An empty range is expected, so no throw: it would be retried and reported.
        logger.warn('No data available for custom report', { userId, reportId })
        await prisma.report.update({
          where: attempt.where,
          data: { status: 'FAILED' }
        })
        return { success: false, reportId, userId, reason: 'NO_DATA' }
      }

      // Build custom prompt based on config
      const correctedWorkouts = await correctWorkoutLoads(userId, workouts)
      const prompt = buildCustomPrompt(
        config,
        correctedWorkouts,
        nutrition,
        metrics,
        user,
        timezone,
        await getReadinessScale(userId),
        config.dataType === 'workouts' ? '' : await loadDietaryRestrictions(userId)
      )

      logger.log('Generating structured report with Gemini')

      // Generate structured analysis
      const analysisJson = await generateStructuredAnalysis<any>(
        prompt,
        customReportAnalysisSchema,
        'flash',
        {
          userId,
          operation: 'custom_report_generation',
          entityType: 'Report',
          onUsageLogged: attempt.onUsageLogged,
          entityId: reportId
        }
      )
      assertReportHasContent(analysisJson, customReportAnalysisSchema)

      logger.log('Structured report generated successfully')

      // Save report with JSON structure and link data
      await prisma.$transaction(async (tx) => {
        // Update the report
        await tx.report.update({
          where: attempt.where,
          data: {
            status: 'COMPLETED',
            ...(isCount ? { dateRangeStart: startDate } : {}),
            analysisJson: withRecordFigures(analysisJson, { workouts, nutrition, timezone }) as any,
            modelVersion: 'gemini-2.0-flash-thinking-exp-1219',
            // Store scores if available
            overallScore: analysisJson.scores?.overall ?? null,
            trainingLoadScore: analysisJson.scores?.training_load ?? null,
            recoveryScore: analysisJson.scores?.recovery ?? null,
            progressScore: analysisJson.scores?.progress ?? null,
            consistencyScore: analysisJson.scores?.consistency ?? null,
            // Store explanations
            trainingLoadExplanation: analysisJson.scores?.training_load_explanation ?? null,
            recoveryBalanceExplanation: analysisJson.scores?.recovery_explanation ?? null,
            progressTrendExplanation: analysisJson.scores?.progress_explanation ?? null,
            adaptationReadinessExplanation: analysisJson.scores?.consistency_explanation ?? null,
            injuryRiskExplanation: analysisJson.scores?.overall_explanation ?? null
          }
        })

        // Link workouts to the report
        if (workouts.length > 0) {
          await tx.reportWorkout.createMany({
            data: workouts.map((workout) => ({
              reportId,
              workoutId: workout.id
            }))
          })
        }

        // Link nutrition to the report
        if (nutrition.length > 0) {
          await tx.reportNutrition.createMany({
            data: nutrition.map((nutritionDay) => ({
              reportId,
              nutritionId: nutritionDay.id
            }))
          })
        }
      })

      logger.log('Custom report saved to database', {
        workoutsLinked: workouts.length,
        nutritionLinked: nutrition.length
      })

      return {
        success: true,
        reportId,
        userId,
        dataAnalyzed: {
          workouts: workouts.length,
          nutrition: nutrition.length,
          metrics: metrics.length
        }
      }
    } catch (error) {
      if (!(await failReportAttempt(reportId, error, context, attempt)))
        return SUPERSEDED_RUN_RESULT
      logger.error('Error generating custom report', { error })

      throw error
    }
  }
})
