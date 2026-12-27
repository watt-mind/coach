import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import {
  enqueueWorkoutAnalysis,
  withoutRunningAnalyses
} from '../../utils/workout-analysis-enqueue'
import { workoutRepository } from '../../utils/repositories/workoutRepository'
import { getUserTimezone, getEndOfDayUTC } from '../../utils/date'
import { getQuotaStatus } from '../../utils/quotas/engine'

const MAX_MANUAL_WORKOUT_ANALYSES = 10

/** Without a body, the whole history counts. */
const bodySchema = z.object({ workoutIds: z.array(z.string()).optional() }).nullish()

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Analyze all workouts',
    description:
      'Triggers AI analysis for up to 10 pending workouts per request. With `workoutIds`, only those are considered.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: { workoutIds: { type: 'array', items: { type: 'string' } } }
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
  const user = await requireAuth(event, ['workout:write'])

  const userId = user.id
  const body = await readValidatedBody(event, (value) => bodySchema.parse(value))
  const chosen = body?.workoutIds && new Set(body.workoutIds)

  try {
    const timezone = await getUserTimezone(userId)
    const endOfToday = getEndOfDayUTC(timezone)
    const quotaStatus = await getQuotaStatus(userId, 'workout_analysis')

    // Find all workouts that need analysis (excluding duplicates)
    const pending = await workoutRepository.getPendingAnalysis(userId, endOfToday)
    let workoutsToAnalyze = await withoutRunningAnalyses(
      userId,
      chosen ? pending.filter((workout) => chosen.has(workout.id)) : pending
    )
    const totalPending = workoutsToAnalyze.length

    // Workouts whose analysis failed or died go last, the longest untried first, so that the same
    // ones don't fill every batch. The others stay newest first.
    const triedAt = (workout: (typeof pending)[number]) =>
      workout.aiAnalysisStatus === 'FAILED' || workout.aiAnalysisStatus === 'PROCESSING'
        ? workout.updatedAt.getTime()
        : 0
    workoutsToAnalyze.sort((a, b) => triedAt(a) - triedAt(b))

    // Manual bulk analysis is intentionally batched for every tier to avoid excessive token usage.
    workoutsToAnalyze = workoutsToAnalyze.slice(0, MAX_MANUAL_WORKOUT_ANALYSES)

    const remainingQuota = quotaStatus?.remaining ?? Number.POSITIVE_INFINITY
    if (remainingQuota <= 0) {
      return {
        success: true,
        message:
          'Workout analysis quota reached. Wait for older analyses to expire before starting more.',
        total: workoutsToAnalyze.length,
        triggered: 0,
        failed: 0,
        quotaRemaining: 0
      }
    }

    if (Number.isFinite(remainingQuota)) {
      workoutsToAnalyze = workoutsToAnalyze.slice(0, remainingQuota)
    }

    if (workoutsToAnalyze.length === 0) {
      return {
        success: true,
        message: 'No workouts need analysis',
        total: 0,
        triggered: 0
      }
    }

    // Trigger analysis jobs for each workout with per-user concurrency
    const triggerPromises = workoutsToAnalyze.map(async (workout) => {
      try {
        const { queued, runId } = await enqueueWorkoutAnalysis({
          workoutId: workout.id,
          userId,
          currentStatus: workout.aiAnalysisStatus,
          updatedAt: workout.updatedAt,
          source: 'MANUAL',
          allowReanalysis: workout.aiAnalysisStatus === 'OUTDATED'
        })
        // Not queued: another request claimed this workout first.
        return { success: true, queued, workoutId: workout.id, jobId: runId }
      } catch (error) {
        console.error(`Failed to trigger analysis for workout ${workout.id}:`, error)
        await workoutRepository.updateStatus(workout.id, 'FAILED')
        return {
          success: false,
          queued: false,
          workoutId: workout.id,
          error: error instanceof Error ? error.message : 'Unknown error'
        }
      }
    })

    const results = await Promise.all(triggerPromises)
    const successful = results.filter((r) => r.queued).length
    const failed = results.filter((r) => !r.success).length
    const attempted = results.length
    const limitedByQuota =
      quotaStatus &&
      Number.isFinite(quotaStatus.remaining) &&
      quotaStatus.remaining < quotaStatus.limit &&
      attempted < totalPending
    const limitedByBatch = totalPending > attempted

    return {
      success: true,
      message: limitedByQuota
        ? `Analysis started for ${successful} workouts${failed > 0 ? ` (${failed} failed)` : ''}. Limited by ${quotaStatus?.remaining} remaining quota.`
        : limitedByBatch
          ? `Analysis started for ${successful} workouts${failed > 0 ? ` (${failed} failed)` : ''}. Manual bulk analysis runs in batches of ${MAX_MANUAL_WORKOUT_ANALYSES}; use the button again to continue.`
          : `Analysis started for ${successful} workouts${failed > 0 ? ` (${failed} failed)` : ''}`,
      total: workoutsToAnalyze.length,
      triggered: successful,
      failed,
      quotaRemaining: quotaStatus?.remaining ?? null,
      results
    }
  } catch (error) {
    console.error('Failed to trigger workout analyses:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to trigger workout analyses'
    })
  }
})
