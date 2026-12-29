import { z } from 'zod'
import { getServerSession } from '../../utils/session'
import { getUserTimezone } from '../../utils/date'
import { startWeekGeneration } from '../../utils/plans/start-week-generation'

defineRouteMeta({
  openAPI: {
    tags: ['Plans'],
    summary: 'Generate training plan',
    description: 'Triggers a background job to generate a new training plan.',
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            properties: {
              startDate: { type: 'string', format: 'date-time' },
              days: { type: 'integer', default: 7 }
            }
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
                jobId: { type: 'string' },
                message: { type: 'string' }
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
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const userId = (session.user as any).id
  const body = (await readBody(event)) ?? {}

  // Default to 7 days if not specified
  const daysToPlan = body.days || 7
  const startDate = body.startDate ? new Date(body.startDate) : new Date()

  // Trigger the plan generation job with per-user concurrency
  const handle = await startWeekGeneration(
    {
      userId,
      startDate,
      daysToPlan,
      timezone: await getUserTimezone(userId),
      requestedAt: new Date().toISOString()
    },
    { concurrencyKey: userId }
  )

  return {
    success: true,
    jobId: handle.id,
    message: `Generating ${daysToPlan}-day training plan`
  }
})
