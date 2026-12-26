import { requireAdmin } from '../../../utils/auth-guard'
import { monitoredQueues } from '../../../utils/queue'

defineRouteMeta({
  openAPI: {
    tags: ['Admin'],
    summary: 'Get Queue Status',
    description: 'Returns the current status and metrics for all background job queues.',
    responses: {
      200: { description: 'OK' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  await requireAdmin(event)

  const getQueueStats = async (queue: any, name: string) => {
    const counts = await queue.getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed')
    const workers = await queue.getWorkers()

    return {
      name,
      counts,
      workers: workers.length,
      isPaused: await queue.isPaused()
    }
  }

  try {
    const queues = await Promise.all(
      monitoredQueues.map(({ queue, name }) => getQueueStats(queue, name))
    )
    return {
      queues,
      timestamp: new Date().toISOString()
    }
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Failed to fetch queue stats:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch queue stats'
    })
  }
})
