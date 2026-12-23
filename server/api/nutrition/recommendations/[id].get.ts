import { requireAuth } from '../../../utils/auth-guard'
import { prisma } from '../../../utils/db'
import { loadMealMarker } from '../../../utils/nutrition/excluded-meals'

function sanitizeNutritionRecommendation(recommendation: {
  id: string
  date: Date
  scope: string
  windowType: string | null
  status: string
  resultJson: unknown
  runId: string | null
  createdAt: Date
  updatedAt: Date
}) {
  return {
    id: recommendation.id,
    date: recommendation.date,
    scope: recommendation.scope,
    windowType: recommendation.windowType,
    status: recommendation.status,
    resultJson: recommendation.resultJson,
    runId: recommendation.runId,
    createdAt: recommendation.createdAt,
    updatedAt: recommendation.updatedAt
  }
}

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['nutrition:read'])
  const userId = user.id
  const id = getRouterParam(event, 'id')

  if (!id) {
    throw createError({ statusCode: 400, message: 'Recommendation ID is required' })
  }

  const recommendation = await prisma.nutritionRecommendation.findUnique({
    where: { id }
  })

  if (!recommendation || recommendation.userId !== userId) {
    throw createError({ statusCode: 404, message: 'Recommendation not found' })
  }

  // The athlete's constraints may have changed since these options were stored
  const result = recommendation.resultJson as any
  let resultJson = result
  if (result) {
    const markMeal = await loadMealMarker(userId)
    resultJson = { ...result }
    for (const key of ['options', 'recommendations']) {
      if (Array.isArray(result[key])) resultJson[key] = result[key].map(markMeal)
    }
  }

  return {
    success: true,
    recommendation: sanitizeNutritionRecommendation({ ...recommendation, resultJson })
  }
})
