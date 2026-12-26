import { parseIsoDateOrTimestamp } from '../../utils/date'
import { requireAuth } from '../../utils/auth-guard'
import { getEffectiveUserId } from '../../utils/coaching'
import { nutritionPlanService } from '../../utils/services/nutritionPlanService'

const MAX_HOURS = 7 * 24

function parseDateOnlyUtc(value: string, field: string, timeSuffix = 'T00:00:00.000Z') {
  if (!parseIsoDateOrTimestamp(value)) {
    throw createError({ statusCode: 400, message: `Invalid ${field}: ${value}` })
  }
  return new Date(`${value.slice(0, 10)}${timeSuffix}`)
}

export default defineEventHandler(async (event) => {
  await requireAuth(event, ['nutrition:read'])
  const userId = await getEffectiveUserId(event)
  const query = getQuery(event)

  // "The next 24 hours" cross midnight, so they are no range of days.
  if (query.hours !== undefined) {
    const hours = Number(query.hours)
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS) {
      throw createError({ statusCode: 400, message: `Invalid hours: ${query.hours}` })
    }
    const { start, end, ...grocery } = await nutritionPlanService.getGroceryListForHours(
      userId,
      hours
    )
    return { success: true, start: start.toISOString(), end: end.toISOString(), ...grocery }
  }

  const now = new Date()
  const start = query.start
    ? parseDateOnlyUtc(String(query.start), 'start')
    : new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`)
  // `end` went unchecked while `start` was validated, so a malformed end date reached the query as
  // an Invalid Date instead of being rejected.
  const end = query.end
    ? parseDateOnlyUtc(String(query.end), 'end', 'T23:59:59.999Z')
    : new Date(start.getTime() + 48 * 60 * 60 * 1000 - 1)

  if (end < start) {
    throw createError({ statusCode: 400, message: 'end must not be before start' })
  }

  const grocery = await nutritionPlanService.getGroceryList(userId, start, end)

  return {
    success: true,
    start: start.toISOString(),
    end: end.toISOString(),
    ...grocery
  }
})
