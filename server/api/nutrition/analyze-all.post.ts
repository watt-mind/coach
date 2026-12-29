import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { dispatchTask } from '../../utils/task-dispatcher'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { getUserTimezone, getUserLocalDate } from '../../utils/date'
import { buildUserRunTags } from '../../utils/trigger-run-tags'
import { withoutEmptyDays } from '../../utils/nutrition/analyzable-days'
import { getStatusWithoutRun, isAnalysisInProgress } from '../../../shared/analysis-status'

const MAX_MANUAL_NUTRITION_ANALYSES = 10

/** Without a body, the whole history counts. */
const bodySchema = z.object({ nutritionIds: z.array(z.string()).optional() }).nullish()

defineRouteMeta({
  openAPI: {
    tags: ['Nutrition'],
    summary: 'Analyze all nutrition',
    description:
      'Triggers AI analysis for up to 10 pending nutrition records per request. With `nutritionIds`, only those are considered.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: { nutritionIds: { type: 'array', items: { type: 'string' } } }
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
                message: { type: 'string' },
                total: { type: 'integer' },
                triggered: { type: 'integer' },
                failed: { type: 'integer' }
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
  const user = await requireAuth(event, ['nutrition:write'])

  const userId = user.id
  const body = await readValidatedBody(event, (value) => bodySchema.parse(value))
  const chosen = body?.nutritionIds && new Set(body.nutritionIds)

  try {
    const timezone = await getUserTimezone(userId)
    const today = getUserLocalDate(timezone)

    // Find all nutrition records that need analysis
    const pending = (await nutritionRepository.getPendingAnalysis(userId, today)).filter(
      (n) => !isAnalysisInProgress(n.aiAnalysisStatus, n.updatedAt) && (!chosen || chosen.has(n.id))
    )
    let nutritionToAnalyze = await withoutEmptyDays(userId, timezone, pending)
    const totalPending = nutritionToAnalyze.length

    // Days whose analysis failed go last, the longest untried first, so that the same ones don't
    // fill every batch. The others stay newest first.
    const failedAt = (n: (typeof nutritionToAnalyze)[number]) =>
      n.aiAnalysisStatus === 'FAILED' || n.aiAnalysisStatus === 'QUOTA_EXCEEDED'
        ? n.updatedAt.getTime()
        : 0
    nutritionToAnalyze.sort((a, b) => failedAt(a) - failedAt(b))

    // Manual bulk analysis is intentionally batched for every tier to avoid excessive token usage.
    nutritionToAnalyze = nutritionToAnalyze.slice(0, MAX_MANUAL_NUTRITION_ANALYSES)

    if (nutritionToAnalyze.length === 0) {
      return {
        success: true,
        message: 'No nutrition records need analysis',
        total: 0,
        triggered: 0
      }
    }

    // Trigger analysis jobs for each nutrition record with per-user concurrency
    const triggerPromises = nutritionToAnalyze.map(async (nutrition) => {
      try {
        if (!(await nutritionRepository.claimAnalysis(nutrition))) {
          return { success: true, queued: false, nutritionId: nutrition.id }
        }
        const handle = await dispatchTask(
          'analyze-nutrition',
          {
            nutritionId: nutrition.id
          },
          {
            concurrencyKey: userId,
            tags: buildUserRunTags(userId, [`nutrition:${nutrition.id}`])
          }
        )
        return { success: true, queued: true, nutritionId: nutrition.id, jobId: handle.id }
      } catch (error) {
        console.error(`Failed to trigger analysis for nutrition ${nutrition.id}:`, error)
        const current = await nutritionRepository.getById(nutrition.id, userId)
        await nutritionRepository.updateAnalysis(nutrition.id, ['PENDING'], {
          aiAnalysisStatus: getStatusWithoutRun(
            nutrition.aiAnalysisStatus,
            !!current?.aiAnalysisJson
          )
        })
        return {
          success: false,
          queued: false,
          nutritionId: nutrition.id,
          error: error instanceof Error ? error.message : 'Unknown error'
        }
      }
    })

    const results = await Promise.all(triggerPromises)
    const successful = results.filter((r) => r.queued).length
    const failed = results.filter((r) => !r.success).length
    const attempted = results.length
    const limitedByBatch = totalPending > attempted

    return {
      success: true,
      message: limitedByBatch
        ? `Analysis started for ${successful} nutrition records${failed > 0 ? ` (${failed} failed)` : ''}. Manual bulk analysis runs in batches of ${MAX_MANUAL_NUTRITION_ANALYSES}; use the button again to continue.`
        : `Analysis started for ${successful} nutrition records${failed > 0 ? ` (${failed} failed)` : ''}`,
      total: nutritionToAnalyze.length,
      triggered: successful,
      failed,
      results
    }
  } catch (error) {
    console.error('Failed to trigger nutrition analyses:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to trigger nutrition analyses'
    })
  }
})
