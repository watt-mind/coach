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

  const processing = {
    success: true,
    workoutId: id,
    status: 'PROCESSING',
    message: 'Analysis is currently being generated'
  }
  // Check if already processing (prevent duplicate concurrent analyses)
  if (isAnalysisProcessing(workout.aiAnalysisStatus, workout.updatedAt)) return processing

  // Claim the workout so a double request queues one job. PENDING only blocks for a while,
  // so that a request whose job was lost can be started again.
  const pending = {
    success: true,
    workoutId: id,
    status: 'PENDING',
    message: 'Workout analysis started'
  }
  // The status can change between the read and the claim, as when an unlink outdates the result
  let current = workout
  for (let attempt = 1; ; attempt++) {
    const { aiAnalysisStatus, updatedAt } = current
    if (isAnalysisProcessing(aiAnalysisStatus, updatedAt)) return processing
    if (isAnalysisInProgress(aiAnalysisStatus, updatedAt)) return pending

    const isUnfinished = aiAnalysisStatus === 'PENDING' || aiAnalysisStatus === 'PROCESSING'
    const claimed = await workoutRepository.updateMany(
      { id, userId, aiAnalysisStatus, ...(isUnfinished ? { updatedAt } : {}) },
      { aiAnalysisStatus: 'PENDING' }
    )
    if (claimed.count > 0) break

    const latest = await workoutRepository.getById(id, userId)
    if (!latest) throw createError({ statusCode: 404, message: 'Workout not found' })
    if (attempt > 1) {
      throw createError({
        statusCode: 409,
        message: 'The workout changed while the analysis was starting. Please try again.'
      })
    }
    current = latest
  }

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
    // The result of an earlier analysis stays. An edit since the claim has set its own status.
    const { aiAnalysisStatus } = current
    const isUnfinished = aiAnalysisStatus === 'PENDING' || aiAnalysisStatus === 'PROCESSING'
    await workoutRepository.updateMany(
      { id, userId, aiAnalysisStatus: 'PENDING' },
      { aiAnalysisStatus: isUnfinished ? 'FAILED' : aiAnalysisStatus }
    )

    throw createError({
      statusCode: 500,
      message: 'Failed to trigger workout analysis'
    })
  }
})
