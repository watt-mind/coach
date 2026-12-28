import { getServerSession } from '../../utils/session'
import { getCalendarDataForUser } from '../../utils/calendar-data'

defineRouteMeta({
  openAPI: {
    tags: ['Calendar'],
    summary: 'Get calendar activities',
    description:
      'Returns a combined list of completed and planned workouts, along with nutrition and wellness data.',
    inputSchema: [
      {
        name: 'includeNutrition',
        in: 'query',
        schema: { type: 'boolean', default: true },
        description: 'Include nutrition and estimated fueling plans.'
      },
      {
        name: 'startDate',
        in: 'query',
        required: true,
        schema: { type: 'string', format: 'date-time' }
      },
      {
        name: 'endDate',
        in: 'query',
        required: true,
        schema: { type: 'string', format: 'date-time' }
      }
    ],
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid date parameters' },
      401: { description: 'Unauthorized' }
    }
  }
})

const MAX_CALENDAR_SPAN_DAYS = 366

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const query = getQuery(event)
  const startDate = query.startDate ? new Date(query.startDate as string) : new Date()
  const endDate = query.endDate ? new Date(query.endDate as string) : new Date()

  if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
    throw createError({
      statusCode: 400,
      message: 'Invalid date parameters'
    })
  }

  const spanMs = endDate.getTime() - startDate.getTime()
  if (spanMs < 0 || spanMs > MAX_CALENDAR_SPAN_DAYS * 86_400_000) {
    throw createError({
      statusCode: 400,
      message: `Date range must be non-negative and at most ${MAX_CALENDAR_SPAN_DAYS} days`
    })
  }

  const userId = (session.user as any).id
  return await getCalendarDataForUser(userId, startDate, endDate, {
    includeNutrition: query.includeNutrition !== 'false',
    includeGoals: true,
    includeThresholds: true,
    includePersonalBests: true
  })
})
