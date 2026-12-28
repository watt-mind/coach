import { defineEventHandler, createError, getQuery } from 'h3'
import { getServerSession } from '../../../utils/session'
import { prisma } from '../../../utils/db'
import type { Prisma } from '@prisma/client'

const FILTER_CACHE_TTL_MS = 5 * 60 * 1000
let cachedFilters: { operations: string[]; models: string[]; expiresAt: number } | null = null

async function getLogFilterOptions() {
  const now = Date.now()
  if (cachedFilters && cachedFilters.expiresAt > now) {
    return {
      operations: cachedFilters.operations,
      models: cachedFilters.models
    }
  }

  const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000)
  const [operations, models] = await Promise.all([
    prisma.llmUsage.groupBy({
      by: ['operation'],
      where: { createdAt: { gte: thirtyDaysAgo } },
      orderBy: { operation: 'asc' }
    }),
    prisma.llmUsage.groupBy({
      by: ['model'],
      where: { createdAt: { gte: thirtyDaysAgo } },
      orderBy: { model: 'asc' }
    })
  ])

  cachedFilters = {
    operations: operations.map((o) => o.operation),
    models: models.map((m) => m.model),
    expiresAt: now + FILTER_CACHE_TTL_MS
  }

  return {
    operations: cachedFilters.operations,
    models: cachedFilters.models
  }
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const query = getQuery(event)
  const page = Math.max(1, parseInt(query.page as string) || 1)
  const limit = Math.max(1, Math.min(100, parseInt(query.limit as string) || 20))
  const search = typeof query.search === 'string' ? query.search.trim() : ''
  const feedback = query.feedback as string // 'THUMBS_UP', 'THUMBS_DOWN', 'ANY', 'COMMENT'
  const operation = query.operation as string
  const model = query.model as string
  const status = query.status as string // 'success', 'failure'
  const userId = query.userId as string

  const where: Prisma.LlmUsageWhereInput = {}

  if (userId) {
    where.userId = userId
  }

  if (operation) {
    where.operation = operation
  }

  if (model) {
    where.model = model
  }

  if (status === 'success') {
    where.success = true
  } else if (status === 'failure') {
    where.success = false
  }

  if (feedback) {
    if (feedback === 'ANY') {
      where.feedback = { not: null }
    } else if (feedback === 'COMMENT') {
      where.feedbackText = { not: null }
    } else {
      where.feedback = feedback
    }
  }

  if (search) {
    where.OR = [
      { user: { email: { contains: search, mode: 'insensitive' } } },
      { user: { name: { contains: search, mode: 'insensitive' } } },
      { operation: { contains: search, mode: 'insensitive' } },
      { model: { contains: search, mode: 'insensitive' } },
      { errorType: { contains: search, mode: 'insensitive' } },
      { errorMessage: { contains: search, mode: 'insensitive' } },
      { feedbackText: { contains: search, mode: 'insensitive' } }
    ]
  }

  const [total, logs, filters] = await Promise.all([
    prisma.llmUsage.count({ where }),
    prisma.llmUsage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        createdAt: true,
        model: true,
        operation: true,
        totalTokens: true,
        estimatedCost: true,
        success: true,
        durationMs: true,
        feedback: true,
        feedbackText: true,
        errorType: true,
        errorMessage: true,
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            image: true
          }
        }
      }
    }),
    getLogFilterOptions()
  ])

  return {
    logs,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    },
    filters
  }
})
