import { requireAuth } from '../../../utils/auth-guard'
import { nutritionRepository } from '../../../utils/repositories/nutritionRepository'
import { dispatchTask } from '../../../utils/task-dispatcher'
import { assertQuotaAllowed } from '../../../utils/quotas/http'
import { publishTaskRunStartedEvent } from '../../../utils/task-run-events'
import { buildUserRunTags } from '../../../utils/trigger-run-tags'
import { parseCalendarDate } from '../../../utils/date'
import {
  getStatusWithoutRun,
  isAnalysisInProgress,
  isAnalysisProcessing
} from '../../../../shared/analysis-status'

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

  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(id)
  const dateObj = isDate ? parseCalendarDate(id) : null
  if (isDate && !dateObj) {
    throw createError({ statusCode: 400, message: `Invalid calendar date: ${id}` })
  }

  await assertQuotaAllowed(userId, 'nutrition_analysis', undefined, event)

  let nutrition: any = null

  // Check if ID is a date string (YYYY-MM-DD)
  if (dateObj) {
    nutrition = await nutritionRepository.getByDate(userId, dateObj)
  }

  // Fallback to searching by UUID if not found by date or if not a date string
  if (!nutrition) {
    nutrition = await nutritionRepository.getById(id, userId)
  }

  if (!nutrition && dateObj) {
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

  // A claim fails when the row changed since it was read. Only an analysis that now owns it may be
  // reported; after an edit of the food the row is claimed as it is now.
  for (let attempt = 1; ; attempt++) {
    if (isAnalysisProcessing(nutrition.aiAnalysisStatus, nutrition.updatedAt)) {
      return {
        success: true,
        nutritionId,
        status: 'PROCESSING',
        message: 'Analysis is currently being generated'
      }
    }

    if (await nutritionRepository.claimAnalysis(nutrition)) break

    if (isAnalysisInProgress(nutrition.aiAnalysisStatus, nutrition.updatedAt)) {
      return {
        success: true,
        nutritionId,
        status: 'PENDING',
        message: 'Nutrition analysis started'
      }
    }

    nutrition = await nutritionRepository.getById(nutritionId, userId)
    if (!nutrition || attempt === 3) {
      throw createError({
        statusCode: 409,
        message: 'This nutrition entry was updated elsewhere. Please refresh and try again.'
      })
    }
  }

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
    const current = await nutritionRepository.getById(nutritionId, userId)
    // An edit since the claim has set its own status.
    await nutritionRepository.updateAnalysis(nutritionId, ['PENDING'], {
      aiAnalysisStatus: getStatusWithoutRun(nutrition.aiAnalysisStatus, !!current?.aiAnalysisJson)
    })

    throw createError({
      statusCode: 500,
      message: 'Failed to trigger nutrition analysis'
    })
  }
})
