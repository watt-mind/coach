import { assertQuotaAllowed } from '../../../../utils/quotas/http'
import { AI_FEATURE_QUOTA_MESSAGE } from '../../../../utils/quotas/messages'
import { prisma } from '../../../../utils/db'
import { dispatchTask } from '../../../../utils/task-dispatcher'
import { z } from 'zod/v3'
import { getServerSession } from '../../../../utils/session'
import { publishTaskRunStartedEvent } from '../../../../utils/task-run-events'
import { structureGenerationRunTags } from '../../../../utils/trigger-run-tags'

const messageRequestSchema = z.object({
  tone: z.string().optional(),
  context: z.string().optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const workoutId = getRouterParam(event, 'id')
  const body = (await readBody(event)) ?? {}
  const { tone, context } = messageRequestSchema.parse(body)

  const workout = await prisma.plannedWorkout.findFirst({
    where: {
      id: workoutId,
      userId: (session.user as any).id
    }
  })

  if (!workout) {
    throw createError({ statusCode: 404, message: 'Workout not found' })
  }

  const userId = (session.user as any).id
  await assertQuotaAllowed(userId, 'generate_workout_messages', AI_FEATURE_QUOTA_MESSAGE, event)
  const tags = structureGenerationRunTags({
    userId,
    plannedWorkoutId: workout.id,
    source: 'api'
  })
  const handle = await dispatchTask(
    'generate-workout-messages',
    {
      plannedWorkoutId: workout.id,
      tone,
      context,
      requestedAt: new Date().toISOString()
    },
    {
      // One at a time, so that the task sees the usage of the run before it.
      concurrencyKey: userId,
      tags
    }
  )

  await publishTaskRunStartedEvent(userId, 'generate-workout-messages', handle, { tags })

  return { success: true, jobId: handle.id }
})
