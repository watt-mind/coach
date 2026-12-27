import { z } from 'zod/v3'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import {
  getLibraryAccessContext,
  getReadableLibraryOwnerIds,
  parseLibraryScope
} from '../../../../utils/library-access'
import { structureGenerationRunTags } from '../../../../utils/trigger-run-tags'
import { publishTaskRunStartedEvent } from '../../../../utils/task-run-events'
import { dispatchTask } from '../../../../utils/task-dispatcher'

const adjustSchema = z.object({
  durationMinutes: z.number().int().positive().max(1440).optional(),
  intensity: z.string().optional(),
  feedback: z.string().optional()
})

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, message: 'Unauthorized' })
  }

  const id = getRouterParam(event, 'id')
  if (!id) {
    throw createError({ statusCode: 400, message: 'Missing workout template ID' })
  }

  const body = await readBody(event)
  const parsed = adjustSchema.safeParse(body)
  if (!parsed.success) {
    throw createError({ statusCode: 400, message: 'Invalid workout adjustment' })
  }
  const adjustments = parsed.data
  const context = getLibraryAccessContext(session.user)
  const scope = parseLibraryScope(getQuery(event).scope, context.isCoaching ? 'all' : 'athlete')

  const template = await (prisma as any).workoutTemplate.findFirst({
    where: {
      id,
      userId: { in: getReadableLibraryOwnerIds(context, scope) }
    }
  })

  if (!template) {
    throw createError({ statusCode: 404, message: 'Workout template not found' })
  }

  const sessionUserId = session.user.id
  const tags = [
    ...structureGenerationRunTags({
      userId: sessionUserId,
      workoutTemplateId: template.id,
      source: 'library'
    }),
    `template-owner:${template.userId}`
  ]
  const handle = await dispatchTask(
    'adjust-structured-workout',
    {
      workoutTemplateId: template.id,
      adjustments,
      requestedAt: new Date().toISOString()
    },
    {
      concurrencyKey: template.userId,
      tags
    }
  )

  await publishTaskRunStartedEvent(sessionUserId, 'adjust-structured-workout', handle, {
    tags
  })

  return { success: true, jobId: handle.id }
})
