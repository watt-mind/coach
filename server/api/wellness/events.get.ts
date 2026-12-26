import { requireAuth } from '../../utils/auth-guard'
import {
  parseIsoDateOrTimestamp,
  getStartOfYearUTC,
  getUserLocalDate,
  getUserTimezone
} from '../../utils/date'
import { getWellnessEventOverlaysForUser } from '../../utils/services/wellnessEventService'

defineRouteMeta({
  openAPI: {
    tags: ['Wellness'],
    summary: 'List normalized wellness events',
    description:
      'Returns normalized wellness events from synced tags and wellness-related calendar periods for chart overlays and AI context.',
    security: [{ bearerAuth: [] }],
    inputSchema: [
      ...['startDate', 'endDate'].map((name) => ({
        name,
        in: 'query',
        description: 'Inclusive ISO range boundary, supplied as a pair instead of days.',
        schema: { type: 'string' }
      })),
      {
        name: 'days',
        in: 'query',
        description: "Number of days back, clamped to 1-3650, or 'YTD'.",
        schema: { type: ['integer', 'string'], default: 30 }
      }
    ],
    responses: {
      200: {
        description: 'Success'
      },
      401: { description: 'Unauthorized' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['health:read'])
  const userId = user.id
  const timezone = await getUserTimezone(userId)
  const query = getQuery(event)

  let endDate = getUserLocalDate(timezone)

  let startDate = getUserLocalDate(timezone)
  if (query.startDate !== undefined || query.endDate !== undefined) {
    const from = parseIsoDateOrTimestamp(query.startDate)
    const to = parseIsoDateOrTimestamp(query.endDate)
    if (!from || !to || from > to || +to - +from > 3651 * 86400000)
      throw createError({ statusCode: 400, message: 'Invalid date range' })
    startDate = from
    endDate = to
  } else if (query.days === 'YTD') {
    startDate = getStartOfYearUTC(timezone)
  } else {
    const requested = parseInt(query.days as string, 10)
    const days = Number.isNaN(requested) ? 30 : Math.min(Math.max(requested, 1), 3650)
    startDate.setUTCDate(startDate.getUTCDate() - days)
  }
  endDate.setUTCHours(23, 59, 59, 999)
  startDate.setUTCHours(0, 0, 0, 0)

  const overlays = await getWellnessEventOverlaysForUser(userId, {
    startDate,
    endDate
  })

  return overlays.map((eventItem) => ({
    ...eventItem,
    startDate: eventItem.startDate.toISOString(),
    endDate: eventItem.endDate.toISOString()
  }))
})
