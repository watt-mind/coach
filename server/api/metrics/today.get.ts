import { readinessOutOf } from '../../../shared/readiness'
import { getReadinessScale } from '../../utils/readiness-scale'
import { applyMeasurementCorrections } from '../../utils/services/bodyMeasurementService'
import { getServerSession } from '../../utils/session'

defineRouteMeta({
  openAPI: {
    tags: ['Metrics'],
    summary: "Get today's wellness metrics",
    description: 'Returns the wellness and recovery metrics for the current day.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                date: { type: 'string', format: 'date-time' },
                hrv: { type: 'number', nullable: true },
                restingHr: { type: 'integer', nullable: true },
                sleepScore: { type: 'integer', nullable: true },
                readiness: { type: 'integer', nullable: true },
                readinessOutOf: {
                  type: 'integer',
                  enum: [10, 100],
                  description: 'The scale of the readiness. Absent without one.'
                },
                recoveryScore: { type: 'integer', nullable: true }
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
  const timezone = await getUserTimezone(userId)
  const todayDateOnly = getUserLocalDate(timezone)

  const stored = await prisma.wellness.findUnique({
    where: {
      userId_date: {
        userId,
        date: todayDateOnly
      }
    }
  })
  // As the athlete left the values in Measurements
  const metric = stored && (await applyMeasurementCorrections(userId, [stored]))[0]!

  if (metric?.readiness == null) return metric
  const readinessScale = await getReadinessScale(userId)
  return {
    ...metric,
    readinessOutOf: readinessOutOf(metric.readiness, { ...metric, readinessScale })
  }
})
