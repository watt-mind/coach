import { defineEventHandler, getQuery, setResponseHeader } from 'h3'
import { getUserLocalDate, getUserTimezone, parseIsoDateOrTimestamp } from '../../utils/date'
import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { nutritionPlanService } from '../../utils/services/nutritionPlanService'

function parseDateOnlyUtcStart(value: string) {
  if (!parseIsoDateOrTimestamp(value)) {
    throw createError({ statusCode: 400, message: `Invalid start date: ${value}` })
  }
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
}

function parseDateOnlyUtcEnd(value: string) {
  if (!parseIsoDateOrTimestamp(value)) {
    throw createError({ statusCode: 400, message: `Invalid end date: ${value}` })
  }
  return new Date(`${value.slice(0, 10)}T23:59:59.999Z`)
}

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['nutrition:read'])
  const userId = await getEffectiveUserId(event)
  const query = getQuery(event)

  const start = query.start
    ? parseDateOnlyUtcStart(query.start as string)
    : getUserLocalDate(await getUserTimezone(userId))
  const end = query.end
    ? parseDateOnlyUtcEnd(query.end as string)
    : new Date(
        new Date(start.getTime() + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) +
          'T23:59:59.999Z'
      )

  try {
    const plan = await nutritionPlanService.getPlanForRange(userId, start, end)
    if (plan) return plan

    // Returning null sends an empty 204, which the mobile app cannot read as "no plan"
    setResponseHeader(event, 'content-type', 'application/json')
    return 'null'
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Failed to fetch nutrition plan:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch nutrition plan'
    })
  }
})
