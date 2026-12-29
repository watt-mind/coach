import { defineEventHandler, readBody } from 'h3'
import { getUserLocalDate, getUserTimezone, parseIsoDateOrTimestamp } from '../../../utils/date'
import { requireAuth } from '../../../utils/auth-guard'
import { nutritionPlanService } from '../../../utils/services/nutritionPlanService'

function parseDateOnlyUtcStart(value: string) {
  if (!parseIsoDateOrTimestamp(value)) {
    throw createError({ statusCode: 400, message: `Invalid startDate: ${value}` })
  }
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
}

function parseDateOnlyUtcEnd(value: string) {
  if (!parseIsoDateOrTimestamp(value)) {
    throw createError({ statusCode: 400, message: `Invalid endDate: ${value}` })
  }
  return new Date(`${value.slice(0, 10)}T23:59:59.999Z`)
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const userId = user.id
  const body = (await readBody(event)) ?? {}

  const start = body.startDate
    ? parseDateOnlyUtcStart(body.startDate)
    : getUserLocalDate(await getUserTimezone(userId))
  const end = body.endDate
    ? parseDateOnlyUtcEnd(body.endDate)
    : new Date(
        new Date(start.getTime() + 6 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10) +
          'T23:59:59.999Z'
      )

  if (end < start) {
    throw createError({ statusCode: 400, message: 'endDate must not be before startDate' })
  }

  try {
    const plan = await nutritionPlanService.generateDraftPlan(userId, start, end)
    return plan
  } catch (error: any) {
    if (error?.statusCode && error.statusCode < 500) throw error
    console.error('Failed to generate nutrition plan:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to generate nutrition plan'
    })
  }
})
