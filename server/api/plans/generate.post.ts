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
              days: { type: 'integer', default: 7, minimum: 1, maximum: 28 }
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

/** Longer than this is a training plan, not a week. */
const MAX_DAYS = 28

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
  const daysToPlan = Number(body.days || 7)
  if (!Number.isInteger(daysToPlan) || daysToPlan < 1 || daysToPlan > MAX_DAYS) {
    throw createError({ statusCode: 400, message: `days must be from 1 to ${MAX_DAYS}` })
  }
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
