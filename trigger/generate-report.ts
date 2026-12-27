import { formatAthleteIdentity } from '../server/utils/athlete-identity'
import './init'
import { AbortTaskRunError, logger, task } from '@trigger.dev/sdk/v3'
import { generateStructuredAnalysis } from '../server/utils/gemini'
import { prisma } from '../server/utils/db'
import { userReportsQueue } from './queues'
import { checkQuota } from '../server/utils/quotas/engine'
import { releaseReportUsage } from '../server/utils/quotas/run-usage'
import {
  fetchReportContext,
  renderPrompt,
  convertStructuredToMarkdown
} from '../server/utils/report-engine'
import { isReportContextEmpty } from '../server/utils/report-data'
import { withCurrentDefinition } from '../server/utils/report-template'
import { loadWeekPlan, withoutConsistencyScore } from '../server/utils/report-schedule'

import { withRecordFigures } from '../server/utils/report-records'
import { registerTaskHandler } from '../server/utils/task-registry'
import {
  BACKGROUND_AI_RETRY,
  isRetryAttempt,
  type TaskAttemptContext
} from '../server/utils/task-retry'
import {
  assertReportHasContent,
  failReportAttempt,
  SUPERSEDED_RUN_RESULT
} from '../server/utils/analysis-run'

const WEEKLY_TEMPLATE_ID = '00000000-0000-0000-0000-000000000002'

export async function runGenerateReport(
  payload: {
    userId: string
    reportId: string
    templateId?: string
    /** The one the athlete had at the request. Jobs queued by older releases have none. */
    timezone?: string
  },
  context?: TaskAttemptContext
) {
  const { userId, reportId, templateId } = payload

  logger.log('Starting unified report generation', { userId, reportId, templateId })

  // 1. Fetch Report and Template
  const report = await prisma.report.findUnique({
    where: { id: reportId },
    include: { template: true }
  })

  if (!report) throw new AbortTaskRunError(`Report not found: ${reportId}`)
  if (isRetryAttempt(context)) {
    if (report.status === 'COMPLETED') return SUPERSEDED_RUN_RESULT
    // An attempt that died after the model had answered could not do this itself.
    await releaseReportUsage(reportId)
  }

  // Check Quota
  try {
    await checkQuota(userId, 'unified_report_generation')
  } catch (quotaError: any) {
    if (quotaError.statusCode === 429) {
      logger.warn('Unified report generation quota exceeded', { userId, reportId })
      await prisma.report.update({
        where: { id: reportId },
        data: { status: 'FAILED' }
      })
      return { success: false, reason: 'QUOTA_EXCEEDED' }
    }
    throw quotaError
  }

  // Use template from relation or from payload only when it is a system template or owned by the user
  const accessibleReportTemplate =
    report.template && (report.template.isSystem || report.template.userId === userId)
      ? report.template
      : null
  const storedTemplate =
    accessibleReportTemplate ||
    (templateId
      ? await prisma.reportTemplate.findFirst({
          where: {
            id: templateId,
            OR: [{ isSystem: true }, { userId }]
          }
        })
      : null)

  if (!storedTemplate) {
    const error = new AbortTaskRunError(`Report template not found for report ${reportId}`)
    await failReportAttempt(reportId, error, context)
    throw error
  }
  const template = withCurrentDefinition(storedTemplate)

  // Update report status to PROCESSING and ensure templateId is set
  await prisma.report.update({
    where: { id: reportId },
    data: {
      status: 'PROCESSING',
      templateId: template.id
    }
  })

  try {
    // 2. Fetch Context Data based on template configuration
    const context = await fetchReportContext(
      userId,
      template.inputConfig,
      report.dateRangeEnd,
      payload.timezone
    )

    // Check if this is a nutrition report and if nutrition tracking is disabled
    const isNutritionReport = template.name.toLowerCase().includes('nutrition')
    if (isNutritionReport && !context.user?.nutritionTrackingEnabled) {
      logger.log('Skipping nutrition report because tracking is disabled', {
        userId,
        reportId
      })
      await prisma.report.update({
        where: { id: reportId },
        data: {
          status: 'COMPLETED', // Mark as complete to avoid re-runs
          markdown: 'Nutrition tracking is disabled. This report cannot be generated.'
        }
      })
      return { success: true, skipped: true, reason: 'Nutrition tracking disabled' }
    }

    if (isReportContextEmpty(template.inputConfig, context)) {
      // Expected, so no throw: it would be retried and reported.
      logger.warn('No data available for report', { userId, reportId })
      await prisma.report.update({ where: { id: reportId }, data: { status: 'FAILED' } })
      return { success: false, reportId, userId, reason: 'NO_DATA' }
    }

    // 3. Render Prompt Template
    // Templates are stored in the database, so what they lack is added here
    const weekPlan =
      template.isSystem && template.id === WEEKLY_TEMPLATE_ID
        ? await loadWeekPlan(userId, context.timezone, report.dateRangeEnd ?? new Date())
        : null
    const hasNoPlan = weekPlan?.hasPlan === false

    const prompt = `${renderPrompt((template.outputConfig as any).promptTemplate, context)}

ATHLETE:
${formatAthleteIdentity(context.user)}
${weekPlan ? `\n${weekPlan.text}${hasNoPlan ? '\nGive no consistency score.\n' : ''}` : ''}
Preferred Language: ${context.user?.language || 'English'} (CRITICAL: ALL titles, analysis, summaries, and recommendations MUST be written in this language)`
    const storedSchema = (template.outputConfig as any).schema
    const schema = hasNoPlan ? withoutConsistencyScore(storedSchema) : storedSchema

    const modelPreference = context.user?.aiModelPreference || 'flash'

    logger.log(`Generating structured analysis with Gemini (${modelPreference})`)

    // 4. Generate AI Analysis using structured output
    const structuredAnalysis = await generateStructuredAnalysis<any>(
      prompt,
      schema,
      modelPreference,
      {
        userId,
        operation: 'unified_report_generation',
        entityType: 'Report',
        entityId: reportId
      }
    )

    assertReportHasContent(structuredAnalysis, schema)
    if (hasNoPlan && structuredAnalysis.scores) {
      delete structuredAnalysis.scores.consistency
      delete structuredAnalysis.scores.consistency_explanation
    }

    // 5. Convert structured JSON to Markdown for backward compatibility/fallback
    const markdownAnalysis = convertStructuredToMarkdown(
      structuredAnalysis,
      context.user?.distanceUnits
    )

    logger.log('Analysis generated successfully, saving to database')

    const recordsOf = (entity: string, defaultKey: string): any[] =>
      (template.inputConfig as any).sources
        .filter((source: any) => source.entity === entity)
        .flatMap((source: any) => context[source.key || defaultKey] ?? [])

    // 6. Save results to database in a transaction
    await prisma.$transaction(async (tx) => {
      // Update the report record
      await tx.report.update({
        where: { id: reportId },
        data: {
          status: 'COMPLETED',
          markdown: markdownAnalysis,
          analysisJson: withRecordFigures(structuredAnalysis, {
            workouts: recordsOf('workout', 'workouts'),
            nutrition: recordsOf('nutrition', 'data'),
            timezone: context.timezone
          }) as any,
          modelVersion: modelPreference,
          // The range that was analyzed, which a count of records cannot know up front
          ...(context.dateRange && {
            dateRangeStart: context.dateRange.start,
            dateRangeEnd: context.dateRange.end
          }),
          // Extract scores if they follow the standard schema
          overallScore: structuredAnalysis.scores?.overall ?? null,
          trainingLoadScore: structuredAnalysis.scores?.training_load ?? null,
          recoveryScore: structuredAnalysis.scores?.recovery ?? null,
          progressScore: structuredAnalysis.scores?.progress ?? null,
          consistencyScore: structuredAnalysis.scores?.consistency ?? null,
          // Extract explanations
          trainingLoadExplanation: structuredAnalysis.scores?.training_load_explanation ?? null,
          recoveryBalanceExplanation: structuredAnalysis.scores?.recovery_explanation ?? null,
          progressTrendExplanation: structuredAnalysis.scores?.progress_explanation ?? null,
          adaptationReadinessExplanation:
            structuredAnalysis.scores?.consistency_explanation ?? null,
          injuryRiskExplanation: structuredAnalysis.scores?.overall_explanation ?? null
        }
      })

      // Link related entities (Workouts/Nutrition) to the report
      const sources = (template.inputConfig as any).sources
      for (const source of sources.filter((s: any) => s.entity === 'nutrition')) {
        const days = context[source.key || 'data']
        if (Array.isArray(days) && days.length) {
          await tx.reportNutrition.createMany({
            data: days.map(({ id }) => ({ reportId, nutritionId: id })),
            skipDuplicates: true
          })
        }
      }
      const workoutSources = sources.filter((s: any) => s.entity === 'workout')
      for (const source of workoutSources) {
        const workouts = context[source.key || 'workouts']
        if (workouts && Array.isArray(workouts)) {
          await tx.reportWorkout.createMany({
            data: workouts.map((w: any) => ({
              reportId,
              workoutId: w.id
            })),
            skipDuplicates: true
          })
        }
      }
    })

    return {
      success: true,
      reportId,
      userId,
      templateName: template.name
    }
  } catch (error) {
    logger.error('Error in unified report generation', { error })

    await failReportAttempt(reportId, error, context)

    throw error
  }
}

registerTaskHandler('generate-report', runGenerateReport)

export const generateReportTask = task({
  id: 'generate-report',
  retry: BACKGROUND_AI_RETRY,
  maxDuration: 600,
  queue: userReportsQueue,
  run: async (payload: Parameters<typeof runGenerateReport>[0], context) => {
    return runGenerateReport(payload, context)
  }
})
