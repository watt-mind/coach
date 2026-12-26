import { createHash } from 'node:crypto'
import { z } from 'zod'
import { defineEventHandler } from 'h3'
import { getServerSession } from '../../utils/session'
import { dispatchTask } from '../../utils/task-dispatcher'

defineRouteMeta({
  openAPI: {
    tags: ['Workouts'],
    summary: 'Deduplicate workouts',
    description: 'Triggers a background job to identify and merge duplicate workouts.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                taskId: { type: 'string' }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' }
    }
  }
})

const reviewedGroupsSchema = z
  .array(z.object({ bestWorkoutId: z.string(), workoutIds: z.array(z.string()).min(1) }))
  .optional()

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session || !session.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const body = await readBody(event)
  const { dryRun, targetBestWorkoutIds } = body || {}
  const reviewed = reviewedGroupsSchema.safeParse(body?.reviewedGroups)
  if (!reviewed.success) {
    throw createError({ statusCode: 400, message: 'Invalid reviewed groups' })
  }
  const reviewedGroups = reviewed.data

  try {
    const userId = (session.user as any).id || session.user.email
    const targetIds = Array.isArray(targetBestWorkoutIds)
      ? [...targetBestWorkoutIds].map(String).sort()
      : []
    const selection = reviewedGroups
      ? createHash('sha256').update(JSON.stringify(reviewedGroups)).digest('hex')
      : targetIds.join(',') || 'all'
    const idempotencyKey = `deduplicate-workouts:manual:${userId}:${dryRun ? 'dry' : 'live'}:${selection}`
    const handle = await dispatchTask(
      'deduplicate-workouts',
      { userId, dryRun, targetBestWorkoutIds, reviewedGroups },
      {
        concurrencyKey: userId,
        tags: [`user:${userId}`],
        idempotencyKey,
        // Only for double clicks: a later request may follow new imports, so it needs its own run.
        idempotencyKeyTTL: '10s'
      }
    )

    return {
      success: true,
      taskId: handle.id
    }
  } catch (error) {
    console.error('Error triggering workout deduplication:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to trigger workout deduplication'
    })
  }
})
