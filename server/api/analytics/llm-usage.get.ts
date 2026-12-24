import { defineEventHandler, getQuery, createError } from 'h3'
import { getServerSession } from '../../utils/session'
import { prisma } from '../../utils/db'
import { getTimestampDateKey, getUserTimezone } from '../../utils/date'

const DEFAULT_DAYS = 30
const MAX_DAYS = 365

defineRouteMeta({
  openAPI: {
    tags: ['Analytics'],
    summary: 'Get LLM usage stats',
    description: 'Returns usage statistics for AI model calls.',
    inputSchema: [
      {
        name: 'days',
        in: 'query',
        schema: { type: 'integer', default: 30, minimum: 1, maximum: 365 }
      },
      {
        name: 'groupBy',
        in: 'query',
        schema: { type: 'string', enum: ['operation', 'date', 'model'], default: 'operation' }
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
                summary: {
                  type: 'object',
                  properties: {
                    totalCalls: { type: 'integer' },
                    successfulCalls: { type: 'integer' },
                    failedCalls: { type: 'integer' },
                    totalCost: { type: 'number' },
                    totalTokens: { type: 'integer' }
                  }
                },
                groupedData: { type: 'array' },
                recentUsage: { type: 'array' },
                dateRange: { type: 'object' }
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
  const requestedDays = parseInt(query.days as string)
  const days = requestedDays > 0 ? Math.min(requestedDays, MAX_DAYS) : DEFAULT_DAYS
  const groupBy = (query.groupBy as string) || 'operation' // operation, date, model

  const user = await prisma.user.findUnique({
    where: { email: session.user.email }
  })

  if (!user) {
    throw createError({
      statusCode: 404,
      message: 'User not found'
    })
  }

  // Calculate date range
  const endDate = new Date()
  const startDate = new Date(endDate)
  startDate.setDate(startDate.getDate() - days)

  const where = {
    userId: user.id,
    createdAt: {
      gte: startDate,
      lte: endDate
    }
  }

  // One row per operation, model and outcome, the most recently used first
  const [totals, recent] = await Promise.all([
    prisma.llmUsage.groupBy({
      by: ['operation', 'model', 'success'],
      where,
      _count: { _all: true },
      _sum: {
        estimatedCost: true,
        totalTokens: true,
        promptTokens: true,
        completionTokens: true,
        durationMs: true,
        retryCount: true
      },
      _max: { createdAt: true },
      orderBy: { _max: { createdAt: 'desc' } }
    }),
    prisma.llmUsage.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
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
        createdAt: true
      }
    })
  ])

  // Calculate totals
  const sumOf = (field: keyof (typeof totals)[number]['_sum']) =>
    totals.reduce((sum, row) => sum + (row._sum[field] || 0), 0)
  const totalCalls = totals.reduce((sum, row) => sum + row._count._all, 0)
  const successfulCalls = totals.reduce((sum, row) => sum + (row.success ? row._count._all : 0), 0)
  const failedCalls = totalCalls - successfulCalls
  const totalCost = sumOf('estimatedCost')
  const totalTokens = sumOf('totalTokens')
  const totalPromptTokens = sumOf('promptTokens')
  const totalCompletionTokens = sumOf('completionTokens')
  const avgDuration = totalCalls > 0 ? sumOf('durationMs') / totalCalls : 0
  const totalRetries = sumOf('retryCount')

  // Group data based on groupBy parameter
  const groupedData: Record<string, any> = {}

  if (groupBy === 'operation' || groupBy === 'model') {
    const field: 'operation' | 'model' = groupBy
    totals.forEach((row) => {
      const key = row[field]
      const group = (groupedData[key] ||= { [field]: key, calls: 0, cost: 0, tokens: 0 })
      group.calls += row._count._all
      group.cost += row._sum.estimatedCost || 0
      group.tokens += row._sum.totalTokens || 0
      if (field === 'operation') {
        group.avgDuration = (group.avgDuration || 0) + (row._sum.durationMs || 0)
      }
    })

    if (field === 'operation') {
      Object.values(groupedData).forEach((group: any) => {
        group.avgDuration /= group.calls
      })
    }
  } else if (groupBy === 'date') {
    const timezone = await getUserTimezone(user.id)
    // Every time zone offset is a multiple of 15 minutes, so a quarter hour never spans two days.
    const quarterHours = await prisma.$queryRaw<
      Array<{ quarterHour: number; calls: number; cost: number; tokens: number }>
    >`
      SELECT floor(extract(epoch FROM "createdAt") / 900)::int AS "quarterHour",
             count(*)::int AS calls,
             coalesce(sum("estimatedCost"), 0)::float8 AS cost,
             coalesce(sum("totalTokens"), 0)::float8 AS tokens
      FROM "LlmUsage"
      WHERE "userId" = ${user.id}
        AND "createdAt" >= (${startDate.toISOString()}::timestamptz AT TIME ZONE 'UTC')
        AND "createdAt" <= (${endDate.toISOString()}::timestamptz AT TIME ZONE 'UTC')
      GROUP BY 1
      ORDER BY 1 DESC
    `
    quarterHours.forEach((row) => {
      const key = getTimestampDateKey(new Date(row.quarterHour * 900_000), timezone)
      const group = (groupedData[key] ||= { date: key, calls: 0, cost: 0, tokens: 0 })
      group.calls += row.calls
      group.cost += row.cost
      group.tokens += row.tokens
    })
  }
  return {
    summary: {
      totalCalls,
      successfulCalls,
      failedCalls,
      successRate: totalCalls > 0 ? (successfulCalls / totalCalls) * 100 : 0,
      totalCost: Math.round(totalCost * 10000) / 10000, // Round to 4 decimal places
      totalTokens,
      totalPromptTokens,
      totalCompletionTokens,
      avgDuration: Math.round(avgDuration),
      totalRetries,
      avgRetriesPerCall: totalCalls > 0 ? totalRetries / totalCalls : 0
    },
    groupedData: Object.values(groupedData),
    recentUsage: recent.map((u) => ({
      id: u.id,
      operation: u.operation,
      model: u.model,
      entityType: u.entityType,
      entityId: u.entityId,
      tokens: u.totalTokens,
      cost: u.estimatedCost,
      duration: u.durationMs,
      retries: u.retryCount,
      success: u.success,
      errorType: u.errorType,
      createdAt: u.createdAt
    })),
    dateRange: {
      start: startDate,
      end: endDate,
      days
    }
  }
})
