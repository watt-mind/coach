import { requireAuth } from '../../../utils/auth-guard'
import { nutritionRepository } from '../../../utils/repositories/nutritionRepository'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { assertQuotaAllowed } from '../../../utils/quotas/http'
import { publishTaskRunStartedEvent } from '../../../utils/task-run-events'
import { buildUserRunTags } from '../../../utils/trigger-run-tags'
import { isAnalysisProcessing } from '../../../../shared/analysis-status'

defineRouteMeta({
  openAPI: {
    tags: ['Nutrition'],
    summary: 'Analyze nutrition',
    description: 'Triggers AI analysis for a specific nutrition record.',
    inputSchema: [
      {
        name: 'id',
        in: 'path',
        required: true,
        schema: { type: 'string' },
        description: 'UUID or Date (YYYY-MM-DD)'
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
                nutritionId: { type: 'string' },
                jobId: { type: 'string' },
                status: { type: 'string' },
                message: { type: 'string' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      404: { description: 'Nutrition record not found' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const userId = user.id

  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({
      statusCode: 400,
      message: 'Nutrition ID or Date is required'
    })
  }

  await assertQuotaAllowed(userId, 'nutrition_analysis', undefined, event)

  let nutrition: any = null

  // Check if ID is a date string (YYYY-MM-DD)
  if (/^\d{4}-\d{2}-\d{2}$/.test(id)) {
    const dateObj = new Date(`${id}T00:00:00Z`)
    if (!isNaN(dateObj.getTime())) {
      nutrition = await nutritionRepository.getByDate(userId, dateObj)
    }
  }

  // Fallback to searching by UUID if not found by date or if not a date string
  if (!nutrition) {
    nutrition = await nutritionRepository.getById(id, userId)
  }

  if (!nutrition && /^\d{4}-\d{2}-\d{2}$/.test(id)) {
    const dateObj = new Date(`${id}T00:00:00Z`)
    if (!isNaN(dateObj.getTime())) {
      nutrition = await nutritionRepository.create({
        userId,
        date: dateObj,
        calories: 0,
        protein: 0,
        carbs: 0,
        fat: 0,
        breakfast: [],
        lunch: [],
        dinner: [],
        snacks: []
      })
    }
  }

  if (!nutrition) {
    throw createError({
      statusCode: 404,
      message: 'Nutrition record not found'
    })
  }

  const nutritionId = nutrition.id

  // Allow re-analysis regardless of existing data
  if (nutrition.aiAnalysisStatus === 'COMPLETED' && nutrition.aiAnalysisJson) {
    console.log('Re-analyzing nutrition even though analysis exists')
  }

  // Check if already processing
  if (isAnalysisProcessing(nutrition.aiAnalysisStatus, nutrition.updatedAt)) {
    return {
      success: true,
      nutritionId,
      status: 'PROCESSING',
      message: 'Analysis is currently being generated'
    }
  }

  // Claim the entry so a double request queues one job. PENDING only blocks for a while, so that a
  // request whose job was lost can be started again.
  const pending = {
    success: true,
    nutritionId,
    status: 'PENDING',
    message: 'Nutrition analysis started'
  }
  const isPending = nutrition.aiAnalysisStatus === 'PENDING'
  if (isPending && Date.now() - nutrition.updatedAt.getTime() < 5 * 60 * 1000) return pending

  const isUnfinished = isPending || nutrition.aiAnalysisStatus === 'PROCESSING'
  const claimed = await nutritionRepository.updateMany(
    {
      id: nutritionId,
      aiAnalysisStatus: nutrition.aiAnalysisStatus,
      ...(isUnfinished ? { updatedAt: nutrition.updatedAt } : {})
    },
    { aiAnalysisStatus: 'PENDING' }
  )
  if (claimed.count === 0) return pending

  try {
    const tags = buildUserRunTags(userId, [`nutrition:${nutritionId}`])
    // Trigger background job with per-user concurrency
    const handle = await dispatchTask(
      'analyze-nutrition',
      {
        nutritionId
      },
      {
        concurrencyKey: userId,
        // No fixed job id: a finished job kept under it would swallow this request.
        tags
      }
    )

    await publishTaskRunStartedEvent(userId, 'analyze-nutrition', handle, { tags })

    return {
      success: true,
      nutritionId,
      jobId: handle.id,
      status: 'PENDING',
      message: 'Nutrition analysis started'
    }
  } catch (error) {
    console.error('Failed to trigger nutrition analysis:', error)
    // Update status to failed
    await nutritionRepository.updateStatus(nutritionId, 'FAILED')

    throw createError({
      statusCode: 500,
      message: 'Failed to trigger nutrition analysis'
    })
  }
})
