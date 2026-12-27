import { z } from 'zod'
import { getServerSession } from '../../utils/session'
import { dispatchTask } from '../../utils/task-dispatcher'
import { prisma } from '../../utils/db'
import {
  getEndOfDayUTC,
  getEndOfLocalDateUTC,
  getStartOfDaysAgoUTC,
  getStartOfLocalDateUTC,
  getStartOfYearUTC,
  getUserTimezone,
  isValidCalendarDate
} from '../../utils/date'
import { hasReportData, hasTemplateData } from '../../utils/report-data'
import { withCurrentDefinition } from '../../utils/report-template'
import { assertQuotaAllowed } from '../../utils/quotas/http'
import {
  createReportWithinAllowance,
  findRequestedReport
} from '../../utils/quotas/report-allowance'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'

defineRouteMeta({
  openAPI: {
    tags: ['Reports'],
    summary: 'Generate report',
    description: 'Triggers a background job to generate a new analysis report.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              type: {
                type: 'string',
                enum: [
                  'WEEKLY_ANALYSIS',
                  'LAST_3_WORKOUTS',
                  'LAST_3_NUTRITION',
                  'LAST_7_NUTRITION',
                  'CUSTOM'
                ],
                default: 'WEEKLY_ANALYSIS'
              },
              config: {
                type: 'object',
                description: 'Optional custom configuration for CUSTOM report type'
              },
              requestId: {
                type: 'string',
                format: 'uuid',
                description:
                  'Optional ID of this request. Reuse it when sending the same request again after an error: the report is then created only once.'
              }
            }
          }
        }
      }
    },
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                reportId: { type: 'string' },
                reportType: { type: 'string' },
                jobId: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      },
      400: { description: 'Invalid report type' },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const userId = (session.user as any).id

  const body = await readBody(event)
  const reportType = body.type || 'WEEKLY_ANALYSIS'
  const customConfig = body.config // Custom configuration from the form
  const templateId = body.templateId // Direct template reference

  const parsedRequestId = z.uuid().nullish().safeParse(body.requestId)
  if (!parsedRequestId.success) {
    throw createError({ statusCode: 400, message: 'Invalid request ID' })
  }
  const requestId = parsedRequestId.data
  const repeatedAnswer = (report: { id: string; type: string }) => ({
    success: true,
    reportId: report.id,
    reportType: report.type,
    message: 'Report generation already started'
  })
  if (requestId) {
    // Before the quota check: the first request may have used the last unit.
    const { report: earlier } = await findRequestedReport(userId, requestId)
    if (earlier) return repeatedAnswer(earlier)
  }

  // Mapping of legacy types to new template IDs
  const LEGACY_TEMPLATE_MAP: Record<string, string> = {
    LAST_3_WORKOUTS: '00000000-0000-0000-0000-000000000001',
    WEEKLY_ANALYSIS: '00000000-0000-0000-0000-000000000002'
  }

  // Resolve template ID
  const resolvedTemplateId = templateId || LEGACY_TEMPLATE_MAP[reportType]

  // Validate report type if no templateId
  const validTypes = [
    'WEEKLY_ANALYSIS',
    'LAST_3_WORKOUTS',
    'LAST_3_NUTRITION',
    'LAST_7_NUTRITION',
    'CUSTOM'
  ]
  if (!resolvedTemplateId && !validTypes.includes(reportType)) {
    throw createError({
      statusCode: 400,
      message: `Invalid report type. Must be one of: ${validTypes.join(', ')}`
    })
  }

  let template = null
  if (resolvedTemplateId) {
    template = await prisma.reportTemplate.findFirst({
      where: {
        id: resolvedTemplateId,
        OR: [{ isSystem: true }, { userId }]
      },
      select: { id: true, isSystem: true, inputConfig: true, outputConfig: true }
    })
    if (!template) {
      throw createError({
        statusCode: 404,
        message: 'Report template not found'
      })
    }
  }

  // A custom report without a template logs its usage under its own operation.
  const isCustomReport = !resolvedTemplateId && reportType === 'CUSTOM'
  const quotaOperation = isCustomReport ? 'custom_report_generation' : 'unified_report_generation'
  const quotaMessage = 'Report quota exceeded. Please wait or upgrade your plan.'
  await assertQuotaAllowed(userId, quotaOperation, quotaMessage, event)

  // If it's a CUSTOM report without a templateId, we still use the legacy custom flow for now
  // OR we can create a system template for CUSTOM if it doesn't exist.
  // For now, let's stick to the unified trigger for EVERYTHING that has a template.

  // Determine date range based on report type or custom config
  const timezone = await getUserTimezone(userId)
  let dateRangeStart: Date
  // Whole days: a workout logged without a time counts as noon, which may still be ahead.
  let dateRangeEnd = getEndOfDayUTC(timezone)
  let reportConfig: any = null

  if (reportType === 'CUSTOM' && customConfig) {
    // ... custom config logic remains same ...
    reportConfig = customConfig
    if (customConfig.timeframeType === 'days') {
      const days = customConfig.days || 7
      // Today is one of the days.
      dateRangeStart = getStartOfDaysAgoUTC(timezone, days - 1)
    } else if (customConfig.timeframeType === 'ytd') {
      dateRangeStart = getStartOfYearUTC(timezone)
    } else if (customConfig.timeframeType === 'count') {
      dateRangeStart = getStartOfDaysAgoUTC(timezone, 90)
    } else if (customConfig.timeframeType === 'range') {
      const { startDate, endDate } = customConfig
      if (!isValidCalendarDate(String(startDate)) || !isValidCalendarDate(String(endDate))) {
        throw createError({ statusCode: 400, message: 'Invalid report date range' })
      }
      dateRangeStart = getStartOfLocalDateUTC(timezone, startDate)
      dateRangeEnd = getEndOfLocalDateUTC(timezone, endDate)
    } else {
      dateRangeStart = getStartOfDaysAgoUTC(timezone, 6)
    }
  } else if (reportType === 'LAST_3_WORKOUTS') {
    dateRangeStart = getStartOfDaysAgoUTC(timezone, 30)
  } else if (reportType === 'LAST_3_NUTRITION') {
    dateRangeStart = getStartOfDaysAgoUTC(timezone, 2)
  } else if (reportType === 'LAST_7_NUTRITION') {
    dateRangeStart = getStartOfDaysAgoUTC(timezone, 6)
  } else {
    dateRangeStart = getStartOfDaysAgoUTC(timezone, 6)
  }

  // Without any records there is nothing to write about, so the athlete is told now instead of
  // finding a failed report later.
  const hasData = template
    ? await hasTemplateData(
        userId,
        timezone,
        withCurrentDefinition(template).inputConfig,
        dateRangeEnd
      )
    : await hasReportData(userId, timezone, {
        ...(isCustomReport
          ? reportConfig
          : { dataType: reportType.endsWith('_NUTRITION') ? 'nutrition' : 'workouts' }),
        dateRangeStart,
        dateRangeEnd
      })
  if (!hasData) {
    throw createError({
      statusCode: 400,
      message: 'There is nothing to analyze in this period. Choose a longer period or other data.'
    })
  }

  // Create report record
  const reportData: any = {
    userId,
    type: reportType,
    status: 'PENDING',
    dateRangeStart,
    dateRangeEnd,
    templateId: resolvedTemplateId
  }

  if (reportConfig) {
    reportData.analysisJson = { _customConfig: reportConfig, timezone }
  }

  const report = await createReportWithinAllowance(
    reportData,
    quotaOperation,
    (options) => assertQuotaAllowed(userId, quotaOperation, quotaMessage, event, options),
    requestId
  )
  if (report.repeated) return repeatedAnswer(report)

  try {
    // Trigger background job
    let handle

    if (resolvedTemplateId) {
      // USE UNIFIED TRIGGER
      handle = await dispatchTask(
        'generate-report',
        {
          userId,
          reportId: report.id,
          timezone,
          templateId: resolvedTemplateId
        },
        {
          concurrencyKey: userId,
          tags: [`user:${userId}`, `report:${report.id}`, `template:${resolvedTemplateId}`]
        }
      )
    } else if (isCustomReport) {
      // Legacy Custom flow (to be refactored later if needed)
      handle = await dispatchTask(
        'generate-custom-report',
        {
          userId,
          reportId: report.id,
          timezone,
          config: reportConfig
        },
        {
          concurrencyKey: userId,
          tags: [`user:${userId}`, `report:${report.id}`]
        }
      )
    } else if (reportType === 'LAST_3_NUTRITION') {
      handle = await dispatchTask(
        'analyze-last-3-nutrition',
        {
          userId,
          reportId: report.id,
          timezone
        },
        {
          concurrencyKey: userId,
          tags: [`user:${userId}`, `report:${report.id}`]
        }
      )
    } else if (reportType === 'LAST_7_NUTRITION') {
      handle = await dispatchTask(
        'analyze-last-7-nutrition',
        {
          userId,
          reportId: report.id,
          timezone
        },
        {
          concurrencyKey: userId,
          tags: [`user:${userId}`, `report:${report.id}`]
        }
      )
    } else {
      // Fallback to weekly analysis
      handle = await dispatchTask(
        'generate-weekly-report',
        {
          userId,
          reportId: report.id,
          timezone
        },
        {
          concurrencyKey: userId,
          tags: [`user:${userId}`, `report:${report.id}`]
        }
      )
    }

    const triggeredTaskIdentifier = resolvedTemplateId
      ? 'generate-report'
      : reportType === 'CUSTOM'
        ? 'generate-custom-report'
        : reportType === 'LAST_3_NUTRITION'
          ? 'analyze-last-3-nutrition'
          : reportType === 'LAST_7_NUTRITION'
            ? 'analyze-last-7-nutrition'
            : 'generate-weekly-report'

    await publishTaskRunStartedEvent(userId, triggeredTaskIdentifier, handle)

    return {
      success: true,
      reportId: report.id,
      reportType,
      jobId: handle.id,
      message: 'Report generation started'
    }
  } catch (error) {
    console.error('Failed to trigger report generation:', error)
    // Update report status to failed
    await prisma.report.update({
      where: { id: report.id },
      data: { status: 'FAILED' }
    })

    throw createError({
      statusCode: 500,
      message: 'Failed to trigger report generation'
    })
  }
})
