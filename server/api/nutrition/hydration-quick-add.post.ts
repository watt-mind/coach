import { z } from 'zod/v3'
import { requireAuth } from '../../utils/auth-guard'
import { getEntryTimeOnDay, getUserTimezone, parseCalendarDate } from '../../utils/date'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../../utils/repositories/nutritionRepository'
import {
  normalizeFluidFields,
  recalculateNutritionTotals,
  recalculateTotalsAfterItemChange
} from '../../utils/nutrition/totals'
import { deletedEntries } from '../../utils/nutrition/synced-day'
import { metabolicService } from '../../utils/services/metabolicService'

const quickAddSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  volumeMl: z.number().int().positive().max(5000),
  /** Chosen by the client. The same id sent again adds nothing. */
  id: z.string().uuid().optional()
})

defineRouteMeta({
  openAPI: {
    tags: ['Nutrition'],
    summary: 'Quick-add hydration',
    description:
      'Appends a water volume to the nutrition log of a day. Supports session, API key, and OAuth Bearer with nutrition:write.',
    security: [{ bearerAuth: [] }],
    requestBody: {
      content: {
        'application/json': {
          schema: {
            type: 'object',
            required: ['date', 'volumeMl'],
            properties: {
              date: { type: 'string', format: 'date' },
              volumeMl: { type: 'integer', minimum: 1, maximum: 5000 },
              id: {
                type: 'string',
                format: 'uuid',
                description: 'Optional id of the entry. Sending the same id again adds nothing.'
              }
            }
          }
        }
      }
    },
    responses: {
      200: { description: 'Success' },
      400: { description: 'Invalid data' },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:write'])
  const userId = user.id
  const body = quickAddSchema.parse(await readBody(event))
  const date = parseCalendarDate(body.date)

  if (!date) {
    throw createError({
      statusCode: 400,
      message: `Invalid calendar date: ${body.date}`
    })
  }

  const source =
    event.context.authType === 'oauth' ? `oauth:${event.context.oauthAppId}` : 'dashboard'

  const hydrationItem = normalizeFluidFields({
    id: body.id ?? crypto.randomUUID(),
    name: 'Water',
    water_ml: body.volumeMl,
    amount: body.volumeMl,
    unit: 'ml',
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    entryType: 'HYDRATION',
    addsToSyncedTotal: true,
    logged_at: getEntryTimeOnDay(date, await getUserTimezone(userId)).toISOString(),
    source
  })

  const nutrition = await nutritionRepository.getByDate(userId, date)

  let updatedNutrition: Awaited<ReturnType<typeof nutritionRepository.create>>

  if (!nutrition) {
    const snacks = [hydrationItem]
    const totals = recalculateNutritionTotals({ snacks })
    try {
      updatedNutrition = await nutritionRepository.create({
        userId,
        date,
        waterMl: totals.waterMl,
        snacks
      })
    } catch (err: any) {
      // Another request created the row for this date between our read and
      // this create (unique userId+date constraint violation).
      if (err?.code === 'P2002') {
        throw createError({
          statusCode: 409,
          message: 'A hydration entry was added elsewhere for this date. Please retry.'
        })
      }
      throw err
    }
  } else {
    // Merge the new snack entry and the recalculated waterMl total into a
    // single, version-checked write so a concurrent quick-add can never be
    // silently dropped by a lost-update race.
    const expectedUpdatedAt = nutrition.updatedAt
    const currentSnacks = Array.isArray(nutrition.snacks) ? (nutrition.snacks as any[]) : []
    // The entry may have been moved to another meal since the first request
    const isSaved = [currentSnacks, nutrition.breakfast, nutrition.lunch, nutrition.dinner].some(
      (meal) => Array.isArray(meal) && (meal as any[]).some((item) => item?.id === body.id)
    )
    // A late retry must not bring back what was deleted since
    const isDeleted = deletedEntries(nutrition.rawJson).includes(body.id ?? '')
    if (body.id && (isSaved || isDeleted)) {
      return {
        success: true,
        date: body.date,
        addedMl: body.volumeMl,
        totalWaterMl: nutrition.waterMl || 0,
        nutritionId: nutrition.id
      }
    }
    const snacks = [...currentSnacks, hydrationItem]
    const totals = recalculateTotalsAfterItemChange(nutrition, { snacks })

    const result = await nutritionRepository.updateWithVersionCheck(
      nutrition.id,
      expectedUpdatedAt,
      {
        snacks,
        waterMl: totals.waterMl
      }
    )

    if (result === CONCURRENT_UPDATE_CONFLICT) {
      throw createError({
        statusCode: 409,
        message: 'This nutrition entry was updated elsewhere. Please retry.'
      })
    }

    updatedNutrition = result
  }

  await metabolicService.recloseDays(userId, [date])

  return {
    success: true,
    date: body.date,
    addedMl: body.volumeMl,
    totalWaterMl: updatedNutrition.waterMl || 0,
    nutritionId: updatedNutrition.id
  }
})
