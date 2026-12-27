import { requireAuth } from '../../utils/auth-guard'
import { prisma } from '../../utils/db'
import { recommendationRepository } from '../../utils/repositories/recommendationRepository'
import { toRecommendationResponse, withRatings } from '../../utils/recommendation-response'

defineRouteMeta({
  openAPI: {
    tags: ['Recommendations'],
    summary: 'List recommendations',
    parameters: [
      {
        name: 'status',
        in: 'query',
        schema: { type: 'string', enum: ['ACTIVE', 'COMPLETED', 'DISMISSED', 'CLOSED', 'ALL'] }
      },
      { name: 'isPinned', in: 'query', schema: { type: 'boolean' } },
      { name: 'metric', in: 'query', schema: { type: 'string' } },
      { name: 'category', in: 'query', schema: { type: 'string' } },
      { name: 'sourceType', in: 'query', schema: { type: 'string' } },
      { name: 'view', in: 'query', schema: { type: 'string', enum: ['summary'] } },
      { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
      {
        name: 'page',
        in: 'query',
        description: 'From 1. With it, the answer is an object with `recommendations` and `total`.',
        schema: { type: 'integer', minimum: 1 }
      }
    ]
  }
})

export default defineEventHandler(async (event) => {
  const user = await requireAuth(event, ['recommendation:read'])

  const query = getQuery(event)
  const status = query.status as string | undefined
  const isPinned = query.isPinned === 'true'
  const metric = query.metric as string | undefined
  const category = query.category as string | undefined
  const sourceType = query.sourceType as string | undefined
  const limit = parseInt(query.limit as string) || 50
  const page =
    query.page === undefined ? undefined : Math.max(1, parseInt(query.page as string) || 1)

  const summary = query.view === 'summary'
  const filters = {
    status,
    isPinned: query.isPinned !== undefined ? isPinned : undefined,
    metric,
    category,
    sourceType
  }
  const rows = await recommendationRepository.list(user.id, {
    ...filters,
    limit,
    ...(page ? { skip: (page - 1) * limit } : {}),
    ...(summary
      ? {
          select: {
            id: true,
            title: true,
            description: true,
            priority: true,
            status: true,
            generatedAt: true,
            isPinned: true,
            llmUsageId: true,
            sourceType: true,
            metric: true,
            category: true
          }
        }
      : {})
  })

  const recommendations: any = summary
    ? await withRatings(user.id, rows)
    : rows.map(toRecommendationResponse)
  if (!page) return recommendations
  return { recommendations, total: await recommendationRepository.count(user.id, filters) }
})
