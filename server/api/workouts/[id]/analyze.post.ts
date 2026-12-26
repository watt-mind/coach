import { requireAuth } from '../../../utils/auth-guard'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { assertQuotaAllowed } from '../../../utils/quotas/http'
import { publishTaskRunStartedEvent } from '../../../utils/task-run-events'
import { buildUserRunTags } from '../../../utils/trigger-run-tags'
import { isAnalysisInProgress, isAnalysisProcessing } from '../../../../shared/analysis-status'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Analyze workout',
    description: 'Triggers AI analysis for a specific workout.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                workoutId: { type: 'string' },
                jobId: { type: 'string' },
                status: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Workout not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['workout:write'])

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Workout ID is required'
    })
  }

  const userId = user.id
  await assertQuotaAllowed(userId, 'workout_analysis', undefined, event)

  // Fetch the workout
  const workout = await workoutRepository.getById(id, userId)

  if (!workout) {
    throw createError({
      statusCode: 404,
      message: 'Workout not found'
    })
  }

  // Check if already processing (prevent duplicate concurrent analyses)
  if (isAnalysisProcessing(workout.aiAnalysisStatus, workout.updatedAt)) {
    return {
      success: true,
      workoutId: id,
      status: 'PROCESSING',
      message: 'Analysis is currently being generated'
    }
  }

  // Claim the workout so a double request queues one job. PENDING only blocks for a while,
  // so that a request whose job was lost can be started again.
  const pending = {
    success: true,
    workoutId: id,
    status: 'PENDING',
    message: 'Workout analysis started'
  }
  const isPending = workout.aiAnalysisStatus === 'PENDING'
  const isUnfinished = isPending || workout.aiAnalysisStatus === 'PROCESSING'
  if (isAnalysisInProgress(workout.aiAnalysisStatus, workout.updatedAt)) return pending

  const claimed = await workoutRepository.updateMany(
    {
      id,
      userId,
      aiAnalysisStatus: workout.aiAnalysisStatus,
      ...(isUnfinished ? { updatedAt: workout.updatedAt } : {})
    },
    { aiAnalysisStatus: 'PENDING' }
  )
  if (claimed.count === 0) return pending

  try {
    const tags = buildUserRunTags(userId, [`workout:${id}`])
    // Trigger background job with per-user concurrency
    const handle = await dispatchTask(
      'analyze-workout',
      {
        workoutId: id
      },
      {
        concurrencyKey: user.id,
        tags
      }
    )

    await publishTaskRunStartedEvent(userId, 'analyze-workout', handle, { tags })

    return {
      success: true,
      workoutId: id,
      jobId: handle.id,
      status: 'PENDING',
      message: 'Workout analysis started'
    }
  } catch (error) {
    console.error('Failed to trigger workout analysis:', error)
    // Update status to failed
    await workoutRepository.updateStatus(id, 'FAILED')

    throw createError({
      statusCode: 500,
      message: 'Failed to trigger workout analysis'
    })
  }
})
