import { defineEventHandler, createError } from 'h3'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import { getStartOfDaysAgoUTC } from '../../../../utils/date'

function toIsoDate(value: string | Date) {
  return new Date(value).toISOString().split('T')[0]
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const thirtyDaysAgo = getStartOfDaysAgoUTC('UTC', 30)
  const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000)

  const [totals, dailyByDayRaw, dailyByModelRaw, hourlyStatsRaw] = await Promise.all([
    prisma.llmUsage.aggregate({
      where: { createdAt: { gte: thirtyDaysAgo } },
      _sum: {
        promptTokens: true,
        cachedTokens: true
      }
    }),
    prisma.$queryRaw<{ date: string; prompt: bigint; cached: bigint }[]>`
      SELECT
        DATE("createdAt") as date,
        SUM(COALESCE("promptTokens", 0)) as prompt,
        SUM(COALESCE("cachedTokens", 0)) as cached
      FROM "LlmUsage"
      WHERE "createdAt" >= ${thirtyDaysAgo}
      GROUP BY DATE("createdAt")
      ORDER BY date ASC
    `,
    prisma.$queryRaw<{ date: string; model: string; cached: bigint }[]>`
      SELECT
        DATE("createdAt") as date,
        model,
        SUM(COALESCE("cachedTokens", 0)) as cached
      FROM "LlmUsage"
      WHERE "createdAt" >= ${thirtyDaysAgo}
      GROUP BY DATE("createdAt"), model
      ORDER BY date ASC
    `,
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
    `
  ])

  return {
    totals: {
      tokens: {
        prompt: totals._sum.promptTokens || 0,
        cached: totals._sum.cachedTokens || 0
      }
    },
    dailyTokenBreakdown: dailyByDayRaw.map((row) => ({
      date: toIsoDate(row.date),
      prompt: Number(row.prompt),
      cached: Number(row.cached),
      uncached: Math.max(0, Number(row.prompt) - Number(row.cached))
    })),
    dailyCachedTokensByModel: dailyByModelRaw.map((row) => ({
      date: toIsoDate(row.date),
      model: row.model,
      count: Number(row.cached)
    })),
    hourlyStats: hourlyStatsRaw.map((row) => ({
      hour: new Date(row.hour).toISOString(),
      model: row.model,
      prompt: Number(row.prompt),
      cached: Number(row.cached),
      uncached: Math.max(0, Number(row.prompt) - Number(row.cached)),
      cost: Number(row.cost)
    }))
  }
})
