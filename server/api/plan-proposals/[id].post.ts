import { z } from 'zod'
import { requireAuth } from '../../utils/auth-guard'
import { getUserTimezone } from '../../utils/date'
import { answerPlanProposal, getCurrentPlanProposal } from '../../utils/plan-proposals'

defineRouteMeta({
  openAPI: {
    tags: ['Plans'],
    summary: 'Answer a plan suggestion',
    description:
      '`accept` changes the planned workouts, `undo` takes that back within a day, `dismiss` leaves the plan as it is. Bearer `workout:write`.',
    security: [{ bearerAuth: [] }],
    inputSchema: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
    requestBody: {
      required: true,
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['answer'],
            properties: { answer: { type: 'string', enum: ['accept', 'dismiss', 'undo'] } }
          }
        }
      }
    },
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid input' },
      401: { description: 'Unauthorized' },
      404: { description: 'Suggestion not found' },
      409: { description: 'The plan has changed, so the suggestion no longer fits' }
    }
  }
})

const bodySchema = z.object({ answer: z.enum(['accept', 'dismiss', 'undo']) })

export default defineEventHandler(async (event) => {
  const { id: userId } = await requireAuth(event, ['workout:write'])
  const body = bodySchema.safeParse(await readBody(event))
  if (!body.success) throw createError({ statusCode: 400, message: 'Invalid input' })

  const timezone = await getUserTimezone(userId)
  await answerPlanProposal(userId, timezone, getRouterParam(event, 'id')!, body.data.answer)
  return { proposal: await getCurrentPlanProposal(userId, timezone) }
})
