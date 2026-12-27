import type { Prisma } from '@prisma/client'
import { defineEventHandler, getQuery, createError } from 'h3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import { containsText } from '../../../../shared/text-filter'

defineRouteMeta({
  openAPI: {
    tags: ['Analytics'],
    summary: 'Get LLM usage history',
    description: 'Returns a paginated history of AI model calls.',
    inputSchema: [
      {
        name: 'page',
        in: 'query',
        schema: { type: 'integer', default: 1 }
      },
      {
        name: 'pageSize',
        in: 'query',
        schema: { type: 'integer', default: 20 }
      },
      {
        name: 'search',
        in: 'query',
        schema: { type: 'string' }
      },
      {
        name: 'sortBy',
        in: 'query',
        schema: { type: 'string', enum: ['createdAt', 'tokens', 'duration'], default: 'createdAt' }
      },
      {
        name: 'sortDir',
        in: 'query',
        schema: { type: 'string', enum: ['asc', 'desc'], default: 'desc' }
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
                items: { type: 'array' },
                pagination: {
                  type: 'object',
                  properties: {
                    page: { type: 'integer' },
                    pageSize: { type: 'integer' },
                    total: { type: 'integer' },
                    totalPages: { type: 'integer' }
                  }
                }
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
  if (!session?.user?.email) {
    throw createError({
      statusCode: 401,
      message: 'Unauthorized'
    })
  }

  const query = getQuery(event)
  const page = Math.max(1, Math.min(parseInt(query.page as string) || 1, 1_000_000))
  const pageSize = Math.max(1, Math.min(parseInt(query.pageSize as string) || 20, 100))
  const search = typeof query.search === 'string' ? query.search.trim().slice(0, 100) : ''
  const sortDir = query.sortDir === 'asc' ? 'asc' : 'desc'
  const orderBy: Prisma.LlmUsageOrderByWithRelationInput =
    query.sortBy === 'tokens'
      ? { totalTokens: { sort: sortDir, nulls: 'last' } }
      : query.sortBy === 'duration'
        ? { durationMs: { sort: sortDir, nulls: 'last' } }
        : { createdAt: sortDir }

  const user = await prisma.user.findUnique({
    where: { email: session.user.email }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  // Calculate pagination
  const skip = (page - 1) * pageSize

  // Stored names use underscores where the athlete sees spaces.
  const where: Prisma.LlmUsageWhereInput = {
    userId: user.id,
    ...(search
      ? {
          OR: [
            { operation: containsText(search.replace(/\s+/g, '_')) },
            { model: containsText(search) },
            { entityType: containsText(search) }
          ]
        }
      : {})
  }

  // Fetch total count
  const total = await prisma.llmUsage.count({ where })

  // Fetch paginated data
  const items = await prisma.llmUsage.findMany({
    where,
    // The id keeps equal values from moving between pages.
    orderBy: [orderBy, { id: 'asc' }],
    skip,
    take: pageSize,
    select: {
      id: true,
      operation: true,
      model: true,
      entityType: true,
      entityId: true,
      totalTokens: true,
      estimatedCost: true,
      durationMs: true,
      retryCount: true,
      success: true,
      errorType: true,
      createdAt: true,
      feedback: true,
      feedbackText: true
    }
  })

  const totalPages = Math.ceil(total / pageSize)

  return {
    items: items.map((item) => ({
      id: item.id,
      operation: item.operation,
      model: item.model,
      entityType: item.entityType,
      entityId: item.entityId,
      tokens: item.totalTokens,
      cost: item.estimatedCost,
      duration: item.durationMs,
      retries: item.retryCount,
      success: item.success,
      errorType: item.errorType,
      createdAt: item.createdAt,
      feedback: item.feedback,
      feedbackText: item.feedbackText
    })),
    pagination: {
      page,
      pageSize,
      total,
      totalPages,
      from: skip + 1,
      to: Math.min(skip + pageSize, total)
    }
  }
})
