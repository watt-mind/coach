import { defineEventHandler, createError } from 'h3'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import { getStartOfDayUTC, getStartOfDaysAgoUTC } from '../../../../utils/date'

function toIsoDate(value: string | Date) {
  return new Date(value).toISOString().split('T')[0]
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const thirtyDaysAgo = getStartOfDaysAgoUTC('UTC', 30)
  const todayStart = getStartOfDayUTC('UTC')
  const yesterdayStart = getStartOfDaysAgoUTC('UTC', 1)
  const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000)

  const [
    totals,
    usageByModel,
    usageByOperation,
    recentFailures,
    topSpendersRaw,
    topSpendersTodayRaw,
    topSpendersYesterdayRaw,
    dailyByDayRaw,
    dailyByModelRaw,
    dailyByOperationRaw,
    usageByToolRaw,
    dailyToolUsageRaw,
    hourlyStatsRaw,
    feedbackStats,
    recentUsage
  ] = await Promise.all([
    // 1. Headline Metrics
    prisma.llmUsage.aggregate({
      where: { createdAt: { gte: thirtyDaysAgo } },
      _sum: {
        estimatedCost: true,
        totalTokens: true,
        promptTokens: true,
        completionTokens: true,
        cachedTokens: true,
        reasoningTokens: true
      },
      _count: { id: true }
    }),
    // 2. Usage by Model
    prisma.llmUsage.groupBy({
      by: ['model'],
      _count: { id: true },
      _sum: { estimatedCost: true, totalTokens: true },
      where: { createdAt: { gte: thirtyDaysAgo } }
    }),
    // 3. Usage by Operation
    prisma.llmUsage.groupBy({
      by: ['operation'],
      _count: { id: true },
      _sum: { estimatedCost: true },
      where: { createdAt: { gte: thirtyDaysAgo } }
    }),
    // 4. Recent Failures
    prisma.llmUsage.findMany({
      where: {
        success: false,
        createdAt: { gte: thirtyDaysAgo }
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        operation: true,
        model: true,
        errorType: true,
        errorMessage: true,
        createdAt: true
      }
    }),
    // 5. Top Spenders (30d)
    prisma.llmUsage.groupBy({
      by: ['userId'],
      _sum: { estimatedCost: true },
      where: {
        createdAt: { gte: thirtyDaysAgo },
        userId: { not: null }
      },
      orderBy: { _sum: { estimatedCost: 'desc' } },
      take: 5
    }),
    // 6. Top Spenders Today
    prisma.llmUsage.groupBy({
      by: ['userId'],
      _sum: { estimatedCost: true },
      where: {
        createdAt: { gte: todayStart },
        userId: { not: null }
      },
      orderBy: { _sum: { estimatedCost: 'desc' } },
      take: 5
    }),
    // 7. Top Spenders Yesterday
    prisma.llmUsage.groupBy({
      by: ['userId'],
      _sum: { estimatedCost: true },
      where: {
        createdAt: { gte: yesterdayStart, lt: todayStart },
        userId: { not: null }
      },
      orderBy: { _sum: { estimatedCost: 'desc' } },
      take: 5
    }),
    // 8. Combined daily LlmUsage rollup (cost, requests, users, chat, tokens, feedback)
    prisma.$queryRaw<
      {
        date: string
        cost: number
        requests: bigint
        users: bigint
        chat_requests: bigint
        chat_users: bigint
        prompt: bigint
        cached: bigint
        feedback_count: bigint
      }[]
    >`
      SELECT
        DATE("createdAt") as date,
        SUM("estimatedCost") as cost,
        COUNT(*) as requests,
        COUNT(DISTINCT "userId") as users,
        COUNT(*) FILTER (WHERE "operation" = 'chat') as chat_requests,
        COUNT(DISTINCT "userId") FILTER (WHERE "operation" = 'chat') as chat_users,
        SUM(COALESCE("promptTokens", 0)) as prompt,
        SUM(COALESCE("cachedTokens", 0)) as cached,
        COUNT(*) FILTER (WHERE "feedback" IS NOT NULL) as feedback_count
      FROM "LlmUsage"
      WHERE "createdAt" >= ${thirtyDaysAgo}
      GROUP BY DATE("createdAt")
      ORDER BY date ASC
    `,
    // 9. Combined daily-by-model rollup (cost, users, cached, total tokens)
    prisma.$queryRaw<
      {
        date: string
        model: string
        cost: number
        users: bigint
        cached: bigint
        tokens: bigint
      }[]
    >`
      SELECT
        DATE("createdAt") as date,
        model,
        SUM("estimatedCost") as cost,
        COUNT(DISTINCT "userId") as users,
        SUM(COALESCE("cachedTokens", 0)) as cached,
        SUM(COALESCE("totalTokens", 0)) as tokens
      FROM "LlmUsage"
      WHERE "createdAt" >= ${thirtyDaysAgo}
      GROUP BY DATE("createdAt"), model
      ORDER BY date ASC
    `,
    // 10. Combined daily-by-operation rollup (count, tokens, failures)
    prisma.$queryRaw<
      {
        date: string
        operation: string
        count: bigint
        tokens: bigint
        failures: bigint
      }[]
    >`
      SELECT
        DATE("createdAt") as date,
        operation,
        COUNT(*) as count,
        SUM(COALESCE("totalTokens", 0)) as tokens,
        COUNT(*) FILTER (WHERE "success" = false) as failures
      FROM "LlmUsage"
      WHERE "createdAt" >= ${thirtyDaysAgo}
      GROUP BY DATE("createdAt"), operation
      ORDER BY date ASC
    `,
    // 11. Tool Usage Stats (from ChatMessage metadata)
    prisma.$queryRaw<{ name: string; count: bigint }[]>`
      SELECT
        tool as name,
        COUNT(*) as count
      FROM "ChatMessage",
           jsonb_array_elements_text(metadata->'toolsUsed') as tool
      WHERE "createdAt" >= ${thirtyDaysAgo}
      GROUP BY tool
      ORDER BY count DESC
      LIMIT 20
    `,
    // 12. Daily Tool Calls per Tool
    prisma.$queryRaw<{ date: string; name: string; count: bigint }[]>`
      SELECT
        DATE("createdAt") as date,
        tool as name,
        COUNT(*) as count
      FROM "ChatMessage",
           jsonb_array_elements_text(metadata->'toolsUsed') as tool
      WHERE "createdAt" >= ${thirtyDaysAgo}
      GROUP BY DATE("createdAt"), tool
      ORDER BY date ASC
    `,
    // 13. Hourly Stats (Past 48 Hours)
    prisma.$queryRaw<
      {
        hour: string
        model: string
        prompt: bigint
        cached: bigint
        cost: number
      }[]
    >`
      SELECT
        DATE_TRUNC('hour', "createdAt") as hour,
        model,
        SUM(COALESCE("promptTokens", 0)) as prompt,
        SUM(COALESCE("cachedTokens", 0)) as cached,
        SUM(COALESCE("estimatedCost", 0)) as cost
      FROM "LlmUsage"
      WHERE "createdAt" >= ${fortyEightHoursAgo}
      GROUP BY hour, model
      ORDER BY hour ASC
    `,
    // 14. AI Feedback Stats
    prisma.llmUsage.groupBy({
      by: ['feedback'],
      _count: { id: true },
      where: {
        createdAt: { gte: thirtyDaysAgo },
        feedback: { not: null }
      }
    }),
    // 15. Recent Usage Records
    prisma.llmUsage.findMany({
      where: { createdAt: { gte: thirtyDaysAgo } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: {
        id: true,
        createdAt: true,
        model: true,
        operation: true,
        totalTokens: true,
        cachedTokens: true,
        estimatedCost: true,
        success: true,
        durationMs: true,
        user: {
          select: {
            email: true
          }
        }
      }
    })
  ])

  const spenderIds = [
    ...new Set(
      [...topSpendersRaw, ...topSpendersTodayRaw, ...topSpendersYesterdayRaw]
        .map((item) => item.userId)
        .filter((id): id is string => Boolean(id))
    )
  ]
  const spenderUsers = spenderIds.length
    ? await prisma.user.findMany({
        where: { id: { in: spenderIds } },
        select: { id: true, name: true, email: true }
      })
    : []
  const userById = new Map(spenderUsers.map((u) => [u.id, u]))

  const mapSpenders = (items: typeof topSpendersRaw) =>
    items.map((item) => {
      const user = item.userId ? userById.get(item.userId) : undefined
      return {
        userId: item.userId,
        name: user?.name,
        email: user?.email,
        cost: item._sum.estimatedCost
      }
    })

  const dailyCosts = dailyByDayRaw.map((row) => ({
    date: toIsoDate(row.date),
    cost: Number(row.cost || 0)
  }))

  const dailyTotalRequests = dailyByDayRaw.map((row) => ({
    date: toIsoDate(row.date),
    count: Number(row.requests)
  }))

  const dailyTotalUsers = dailyByDayRaw
    .filter((row) => Number(row.users) > 0)
    .map((row) => ({
      date: toIsoDate(row.date),
      count: Number(row.users)
    }))

  const dailyChatRequests = dailyByDayRaw
    .filter((row) => Number(row.chat_requests) > 0)
    .map((row) => ({
      date: toIsoDate(row.date),
      count: Number(row.chat_requests),
      userCount: Number(row.chat_users)
    }))

  const dailyTokenBreakdown = dailyByDayRaw.map((row) => ({
    date: toIsoDate(row.date),
    prompt: Number(row.prompt),
    cached: Number(row.cached),
    uncached: Math.max(0, Number(row.prompt) - Number(row.cached))
  }))

  const feedbackByDay = dailyByDayRaw
    .filter((row) => Number(row.feedback_count) > 0)
    .map((row) => ({
      date: toIsoDate(row.date),
      count: Number(row.feedback_count)
    }))

  const dailyCostsByModel = dailyByModelRaw.map((row) => ({
    date: toIsoDate(row.date),
    model: row.model,
    cost: Number(row.cost || 0)
  }))

  const dailyUsersByModel = dailyByModelRaw
    .filter((row) => Number(row.users) > 0)
    .map((row) => ({
      date: toIsoDate(row.date),
      model: row.model,
      count: Number(row.users)
    }))

  const dailyCachedTokensByModel = dailyByModelRaw.map((row) => ({
    date: toIsoDate(row.date),
    model: row.model,
    count: Number(row.cached)
  }))

  const dailyTokensByModel = dailyByModelRaw.map((row) => ({
    date: toIsoDate(row.date),
    model: row.model,
    count: Number(row.tokens)
  }))

  const dailyTokensByOperation = dailyByOperationRaw.map((row) => ({
    date: toIsoDate(row.date),
    operation: row.operation,
    count: Number(row.tokens)
  }))

  const dailyCountsByOperation = dailyByOperationRaw.map((row) => ({
    date: toIsoDate(row.date),
    operation: row.operation,
    count: Number(row.count)
  }))

  const dailyFailuresByOperation = dailyByOperationRaw
    .filter((row) => Number(row.failures) > 0)
    .map((row) => ({
      date: toIsoDate(row.date),
      operation: row.operation,
      count: Number(row.failures)
    }))

  const usageByTool = usageByToolRaw.map((row) => ({
    name: row.name,
    count: Number(row.count)
  }))

  const dailyToolUsage = dailyToolUsageRaw.map((row) => ({
    date: toIsoDate(row.date),
    name: row.name,
    count: Number(row.count)
  }))

  const hourlyStats = hourlyStatsRaw.map((row) => ({
    hour: new Date(row.hour).toISOString(),
    model: row.model,
    prompt: Number(row.prompt),
    cached: Number(row.cached),
    uncached: Math.max(0, Number(row.prompt) - Number(row.cached)),
    cost: Number(row.cost)
  }))

  return {
    totals: {
      requests: totals._count.id,
      cost: totals._sum.estimatedCost || 0,
      tokens: {
        total: totals._sum.totalTokens || 0,
        prompt: totals._sum.promptTokens || 0,
        completion: totals._sum.completionTokens || 0,
        cached: totals._sum.cachedTokens || 0,
        reasoningText: totals._sum.reasoningTokens || 0
      }
    },
    dailyCosts,
    usageByModel: usageByModel
      .map((m) => ({
        model: m.model,
        count: m._count.id,
        cost: m._sum.estimatedCost || 0,
        tokens: m._sum.totalTokens || 0
      }))
      .sort((a, b) => b.count - a.count),
    usageByOperation: usageByOperation
      .map((o) => ({
        operation: o.operation,
        count: o._count.id,
        cost: o._sum.estimatedCost || 0
      }))
      .sort((a, b) => b.count - a.count),
    usageByTool,
    dailyCostsByModel,
    dailyUsersByModel,
    dailyToolUsage,
    dailyChatRequests,
    dailyTotalRequests,
    dailyCachedTokensByModel,
    dailyTokensByModel,
    dailyTokensByOperation,
    dailyCountsByOperation,
    dailyFailuresByOperation,
    dailyTotalUsers,
    dailyTokenBreakdown,
    hourlyStats,
    topSpenders: mapSpenders(topSpendersRaw),
    topSpendersToday: mapSpenders(topSpendersTodayRaw),
    topSpendersYesterday: mapSpenders(topSpendersYesterdayRaw),
    recentFailures,
    feedback: {
      summary: feedbackStats.map((f) => ({ type: f.feedback, count: f._count.id })),
      history: feedbackByDay
    },
    recentUsage
  }
})
