import { requireAuth } from '../../utils/auth-guard'
import { activityRecommendationRepository } from '../../utils/repositories/activityRecommendationRepository'
import { cancelTaskRun, getTaskRun } from '../../utils/task-dispatcher'
import { publishTaskRunUpdateEvent } from '../../utils/task-run-events'
import { prisma } from '../../utils/db'

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event)

  const runId = getRouterParam(event, 'id')
  if (!runId) {
    throw createError({ statusCode: 400, message: 'Missing run ID' })
  }

  try {
    const run = await getTaskRun(runId)
    if (!run) throw createError({ statusCode: 404, message: 'Run not found' })

    // Security check: Ensure the run belongs to the user via tags
    const hasUserTag = run.tags.includes(`user:${user.id}`)

    if (!hasUserTag) {
      throw createError({ statusCode: 404, message: 'Run not found' })
    }

    const result = await cancelTaskRun(runId)
    if (!result.canceled) {
      throw createError({
        statusCode: result.reason === 'NOT_FOUND' ? 404 : 409,
        message:
          result.reason === 'ALREADY_RUNNING'
            ? 'Redis tasks cannot be canceled after execution has started'
            : 'Run cannot be canceled'
      })
    }

    // A cancelled run cannot say so itself.
    await publishTaskRunUpdateEvent(user.id, run.taskIdentifier, runId, {
      status: 'CANCELED',
      startedAt: run.startedAt,
      finishedAt: new Date().toISOString(),
      tags: run.tags
    }).catch((error) => console.warn(`Failed to publish cancellation of run ${runId}:`, error))

    const reportId = run.tags.find((tag) => tag.startsWith('report:'))?.slice('report:'.length)
    if (reportId) {
      await prisma.report.updateMany({
        where: {
          id: reportId,
          userId: user.id,
          status: { in: ['PENDING', 'QUEUED', 'PROCESSING'] }
        },
        data: { status: 'FAILED' }
      })
    }

    const recommendationId = run.tags
      .find((tag) => tag.startsWith('recommendation:'))
      ?.slice('recommendation:'.length)
    if (recommendationId) {
      await activityRecommendationRepository.failUnfinished(recommendationId, user.id)
    }

    return { success: true }
  } catch (error: any) {
    if (error.statusCode) throw error

    console.error(`Failed to cancel run ${runId}:`, error)
    throw createError({ statusCode: 500, message: 'Failed to cancel run' })
  }
})
