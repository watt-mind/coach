import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { publishTaskRunStartedEvent } from '../../../utils/task-run-events'
import { hasWellnessAnalysisData } from '../../../utils/wellness'
import { assertQuotaAllowed } from '../../../utils/quotas/http'
import { getStatusWithoutRun, isAnalysisProcessing } from '../../../../shared/analysis-status'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:write'])
  const userId = user.id
  await assertQuotaAllowed(userId, 'wellness_analysis', undefined, event)

  const param = getRouterParam(event, 'wellnessId') || getRouterParam(event, 'id')

  if (!param) {
    throw createError({ statusCode: 400, message: 'Parameter is required' })
  }

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(param)
  let wellness: any

  if (isUuid) {
    // Fetch the wellness record by ID
    wellness = await prisma.wellness.findUnique({
      where: { id: param }
    })
  } else {
    // Fetch the wellness record by Date
    const date = new Date(param)
    if (isNaN(date.getTime())) {
      throw createError({ statusCode: 400, message: 'Invalid date format' })
    }
    wellness = await prisma.wellness.findUnique({
      where: {
        userId_date: {
          userId,
          date
        }
      }
    })
  }

  if (!wellness) {
    throw createError({ statusCode: 404, message: 'Wellness record not found' })
  }

  if (wellness.userId !== userId) {
    throw createError({ statusCode: 403, message: 'Access denied' })
  }

  const wellnessId = wellness.id

  if (isAnalysisProcessing(wellness.aiAnalysisStatus, wellness.updatedAt)) {
    return { status: 'PROCESSING' }
  }

  if (!hasWellnessAnalysisData(wellness)) {
    throw createError({
      statusCode: 400,
      message: 'This day has nothing to analyze. Add HRV, resting heart rate, sleep or readiness.'
    })
  }

  // Of two requests at the same time, only one starts a run.
  const claimed = await prisma.wellness.updateMany({
    where: {
      id: wellnessId,
      aiAnalysisStatus: wellness.aiAnalysisStatus,
      ...(wellness.aiAnalysisStatus === 'PROCESSING' && { updatedAt: wellness.updatedAt })
    },
    data: { aiAnalysisStatus: 'PROCESSING' }
  })
  if (claimed.count === 0) {
    return { status: 'PROCESSING' }
  }

  try {
    // Trigger the background task
    const handle = await dispatchTask(
      'analyze-wellness',
      {
        wellnessId,
        userId
      },
      {
        concurrencyKey: userId,
        // No fixed job id: a finished job kept under it would swallow this request.
        tags: [`user:${userId}`, `wellness:${wellnessId}`]
      }
    )

    await publishTaskRunStartedEvent(userId, 'analyze-wellness', handle)

    return {
      status: 'PROCESSING',
      jobId: handle.id
    }
  } catch (error: any) {
    console.error('Failed to trigger wellness analysis:', error)

    const current = await prisma.wellness.findUnique({
      where: { id: wellnessId },
      select: { aiAnalysisJson: true }
    })
    // An edit since the claim has set its own status.
    await prisma.wellness.updateMany({
      where: { id: wellnessId, aiAnalysisStatus: 'PROCESSING' },
      data: {
        aiAnalysisStatus: getStatusWithoutRun(wellness.aiAnalysisStatus, !!current?.aiAnalysisJson)
      }
    })

    throw createError({
      statusCode: 500,
      message: 'Failed to start analysis'
    })
  }
})
