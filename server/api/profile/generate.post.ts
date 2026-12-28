import { requireAuth } from '../../utils/auth-guard'
import { dispatchTask } from '../../utils/task-dispatcher'
import { publishTaskRunStartedEvent } from '../../utils/task-run-events'
import { prisma } from '../../utils/db'
import { checkQuota } from '../../utils/quotas/engine'

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Generate athlete profile',
    description: 'Triggers an AI job to analyze data and generate an athlete profile report.',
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
                jobId: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['profile:write'])
  const userId = user.id

  // 0. Quota Check
  try {
    await checkQuota(userId, 'athlete_profile_generation')
  } catch (error: any) {
    if (error.statusCode === 429) {
      throw createError({
        statusCode: 429,
        message: error.message || 'Quota exceeded for athlete profile generation.',
        data: error.data
      })
    }
    throw error
  }

  // Create a report entry for the athlete profile
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  const now = new Date()

  const report = await prisma.report.create({
    data: {
      userId,
      type: 'ATHLETE_PROFILE',
      status: 'PENDING',
      dateRangeStart: thirtyDaysAgo,
      dateRangeEnd: now
    }
  })

  // Trigger the background job with per-user concurrency
  let handle: { id: string }
  try {
    handle = await dispatchTask(
      'generate-athlete-profile',
      {
        userId,
        reportId: report.id
      },
      {
        concurrencyKey: userId,
        tags: [`user:${userId}`, `report:${report.id}`]
      }
    )
  } catch (error) {
    await prisma.report.update({ where: { id: report.id }, data: { status: 'FAILED' } })
    throw error
  }

  await publishTaskRunStartedEvent(userId, 'generate-athlete-profile', handle)

  return {
    success: true,
    reportId: report.id,
    jobId: handle.id,
    message: 'Generating athlete profile'
  }
})
