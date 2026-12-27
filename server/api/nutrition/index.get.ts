import { requireAuth } from '../../utils/auth-guard'
import { nutritionRepository } from '../../utils/repositories/nutritionRepository'
import { prisma } from '../../utils/db'
import {
  applyCanonicalNutritionTargets,
  withLockedTargets
} from '../../utils/nutrition/canonical-targets'
import { withEstimatedTargets } from '../../utils/nutrition/missing-targets'

defineRouteMeta({
  openAPI: {
    tags: ['Nutrition'],
    summary: 'List nutrition data',
    description: 'Returns the recent nutrition logs for the authenticated user.',
    security: [{ bearerAuth: [] }],
    inputSchema: [
      {
        name: 'compact',
        in: 'query',
        schema: { type: 'boolean', default: false },
        description: 'Return the reduced fields used by the web view.'
      },
      {
        name: 'limit',
        in: 'query',
        schema: { type: 'integer', default: 30 }
      },
      {
        name: 'offset',
        in: 'query',
        schema: { type: 'integer', default: 0 },
        description: 'Number of newest days to skip, to page through a long history.'
      },
      {
        name: 'includeTotal',
        in: 'query',
        schema: { type: 'boolean', default: false },
        description: 'Also return `total`, the number of days in the range on all pages.'
      },
      {
        name: 'startDate',
        in: 'query',
        schema: { type: 'string', format: 'date' }
      },
      {
        name: 'endDate',
        in: 'query',
        schema: { type: 'string', format: 'date' }
      }
    ],
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                success: { type: 'boolean' },
                count: { type: 'integer' },
                total: { type: 'integer', description: 'Only with includeTotal=true.' },
                nutrition: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      date: { type: 'string', format: 'date' },
                      calories: { type: 'integer', nullable: true },
                      protein: { type: 'number', nullable: true },
                      carbs: { type: 'number', nullable: true },
                      fat: { type: 'number', nullable: true }
                    }
                  }
                }
              }
            }
          }
        }
      },
      401: { description: 'Unauthorized' },
      403: { description: 'Forbidden' }
    }
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:read'])
  const userId = user.id

  const query = getQuery(event)
  const limitRaw = Array.isArray(query.limit) ? query.limit[0] : query.limit
  const limit = limitRaw ? parseInt(limitRaw as string, 10) : 30
  const offsetRaw = Array.isArray(query.offset) ? query.offset[0] : query.offset
  const offset = offsetRaw ? parseInt(offsetRaw as string, 10) : 0
  const startDateRaw = Array.isArray(query.startDate) ? query.startDate[0] : query.startDate
  const endDateRaw = Array.isArray(query.endDate) ? query.endDate[0] : query.endDate

  const parseDateQuery = (value: unknown, field: 'startDate' | 'endDate') => {
    if (!value || typeof value !== 'string') return undefined
    const parsed = new Date(value)
    if (Number.isNaN(parsed.getTime())) {
      throw createError({
        statusCode: 400,
        message: `Invalid ${field}. Expected an ISO date string (YYYY-MM-DD).`
      })
    }
    return parsed
  }

  const startDate = parseDateQuery(startDateRaw, 'startDate')
  const endDate = parseDateQuery(endDateRaw, 'endDate')

  try {
    const compact = query.compact === 'true'
    const nutrition = await nutritionRepository.getForUser(userId, {
      startDate,
      endDate,
      limit,
      offset,
      orderBy: { date: 'desc' },
      select: compact
        ? {
            id: true,
            date: true,
            calories: true,
            protein: true,
            carbs: true,
            fat: true,
            waterMl: true,
            caloriesGoal: true,
            proteinGoal: true,
            carbsGoal: true,
            fatGoal: true,
            fuelingPlan: true,
            isManualLock: true,
            overallScore: true,
            aiAnalysisStatus: true
          }
        : {
            id: true,
            userId: true,
            date: true,
            calories: true,
            protein: true,
            carbs: true,
            fat: true,
            fiber: true,
            sugar: true,
            breakfast: true,
            lunch: true,
            dinner: true,
            snacks: true,
            caloriesGoal: true,
            proteinGoal: true,
            carbsGoal: true,
            fatGoal: true,
            waterMl: true,
            aiAnalysisStatus: true,
            aiAnalyzedAt: true,
            overallScore: true,
            macroBalanceScore: true,
            qualityScore: true,
            adherenceScore: true,
            hydrationScore: true,
            fuelingPlan: true,
            // The mobile app fills its day notes editor from this list.
            notes: true,
            notesUpdatedAt: true,
            isManualLock: true,
            sourcePrecedence: true,
            startingGlycogenPercentage: true,
            startingFluidDeficit: true,
            endingGlycogenPercentage: true,
            endingFluidDeficit: true,
            createdAt: true,
            updatedAt: true
          }
    })

    // Format dates to avoid timezone issues
    const formattedNutrition = (await withEstimatedTargets(userId, nutrition)).map((n) => ({
      ...applyCanonicalNutritionTargets({
        ...n,
        fuelingPlan: withLockedTargets(n.fuelingPlan as any, n)
      }),
      date: n.date.toISOString().split('T')[0] // YYYY-MM-DD format
    }))

    if (compact)
      return {
        success: true,
        count: formattedNutrition.length,
        nutrition: formattedNutrition.map(({ fuelingPlan, isManualLock, ...day }) => day)
      }

    // Fetch LLM usage for these nutrition records
    const nutritionIds = nutrition.map((n) => n.id)
    const llmUsages =
      nutritionIds.length > 0
        ? await prisma.llmUsage.findMany({
            where: {
              entityId: { in: nutritionIds },
              entityType: 'Nutrition',
              success: true
            },
            // The map below keeps the last row of an entry, so the newest one.
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              entityId: true,
              feedback: true,
              feedbackText: true
            }
          })
        : []

    // Create a map for faster lookup
    const usageMap = new Map(llmUsages.map((u) => [u.entityId, u]))

    // Attach usage data to nutrition records
    const finalNutrition = formattedNutrition.map((n) => {
      const usage = usageMap.get(n.id)
      return {
        ...n,
        llmUsageId: usage?.id,
        feedback: usage?.feedback,
        feedbackText: usage?.feedbackText
      }
    })

    return {
      success: true,
      count: finalNutrition.length,
      ...(query.includeTotal === 'true' && {
        total: await nutritionRepository.count(userId, { startDate, endDate })
      }),
      nutrition: finalNutrition
    }
  } catch (error) {
    console.error('Error fetching nutrition data:', error)
    throw createError({
      statusCode: 500,
      message: 'Failed to fetch nutrition data'
    })
  }
})
