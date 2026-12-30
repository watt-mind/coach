import { Prisma } from '@prisma/client'
import { prisma } from './db'
import { ATHLETE_DAILY_CEILINGS, appDailyCostLimit } from './quotas/cost-ceiling'

const DAY_MS = 24 * 60 * 60 * 1000
const BASELINE_DAYS = 14

export type AiCostTotals = {
  usd: number
  calls: number
  failed: number
  promptTokens: number
  cachedTokens: number
  completionTokens: number
}

export type AiCostReport = {
  from: Date
  to: Date
  total: AiCostTotals
  /** Median cost of the 14 days before, null without any use in them. */
  baselineUsd: number | null
  jumped: boolean
  chatCacheRatio: number | null
  byProvider: [string, AiCostTotals][]
  byModel: [string, AiCostTotals][]
  byOperation: [string, AiCostTotals][]
  byPlan: [string, AiCostTotals][]
  /** Athletes who used more than the ceiling of the free plan. */
  heavyAthletes: { userId: string; usd: number; calls: number }[]
}

type UsageRow = AiCostTotals & {
  provider: string
  model: string
  operation: string
  paid: boolean
}

// The same rows as MODEL_CALLS in quotas/cost-ceiling.ts
const modelCalls = Prisma.sql`l."provider" <> 'internal' AND NOT (l."success" AND (
  l."operation" = 'chat_attempt'
  OR (l."operation" = 'chat_turn_start' AND l."promptTokens" IS NULL)
))`

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2
}

/** Twice the usual cost and at least a dollar more, so that quiet days raise no alarm. */
export function isCostJump(usd: number, baselineUsd: number | null): boolean {
  return usd > Math.max(2 * (baselineUsd ?? 0), (baselineUsd ?? 0) + 1)
}

export function cacheRatio(totals: AiCostTotals): number | null {
  return totals.promptTokens > 0 ? totals.cachedTokens / totals.promptTokens : null
}

function sumUp(rows: AiCostTotals[]): AiCostTotals {
  const sum = (key: keyof AiCostTotals) => rows.reduce((total, row) => total + row[key], 0)
  return {
    usd: sum('usd'),
    calls: sum('calls'),
    failed: sum('failed'),
    promptTokens: sum('promptTokens'),
    cachedTokens: sum('cachedTokens'),
    completionTokens: sum('completionTokens')
  }
}

function groupBy(rows: UsageRow[], name: (row: UsageRow) => string): [string, AiCostTotals][] {
  const names = [...new Set(rows.map(name))]
  return names
    .map((key): [string, AiCostTotals] => [key, sumUp(rows.filter((row) => name(row) === key))])
    .sort(([, a], [, b]) => b.usd - a.usd)
}

/** The AI costs of the 24 hours before `to`, next to the 14 days before them. */
export async function readAiCosts(to: Date): Promise<AiCostReport> {
  const from = new Date(to.getTime() - DAY_MS)
  const baselineFrom = new Date(from.getTime() - BASELINE_DAYS * DAY_MS)
  const freeCeiling = ATHLETE_DAILY_CEILINGS.FREE

  const [rows, days, heavyAthletes] = await Promise.all([
    prisma.$queryRaw<UsageRow[]>`
      SELECT l."provider", l."model", l."operation",
        COALESCE(u."subscriptionTier"::text <> 'FREE', false) AS "paid",
        COALESCE(SUM(l."estimatedCost"), 0)::float8 AS "usd",
        COUNT(*)::int AS "calls",
        (COUNT(*) FILTER (WHERE NOT l."success"))::int AS "failed",
        COALESCE(SUM(l."promptTokens"), 0)::float8 AS "promptTokens",
        COALESCE(SUM(l."cachedTokens"), 0)::float8 AS "cachedTokens",
        COALESCE(SUM(l."completionTokens"), 0)::float8 AS "completionTokens"
      FROM "LlmUsage" l
      LEFT JOIN "User" u ON u."id" = l."userId"
      WHERE l."createdAt" >= ${from} AND l."createdAt" < ${to}
        AND ${modelCalls}
      GROUP BY 1, 2, 3, 4
    `,
    prisma.$queryRaw<{ usd: number }[]>`
      SELECT COALESCE(SUM(l."estimatedCost"), 0)::float8 AS "usd"
      FROM "LlmUsage" l
      WHERE l."createdAt" >= ${baselineFrom} AND l."createdAt" < ${from} AND ${modelCalls}
      GROUP BY FLOOR(EXTRACT(EPOCH FROM (${from}::timestamp - l."createdAt")) / 86400)
    `,
    prisma.$queryRaw<{ userId: string; usd: number; calls: number }[]>`
      SELECT l."userId", COALESCE(SUM(l."estimatedCost"), 0)::float8 AS "usd",
        COUNT(*)::int AS "calls"
      FROM "LlmUsage" l
      WHERE l."createdAt" >= ${from} AND l."createdAt" < ${to}
        AND l."userId" IS NOT NULL AND ${modelCalls}
      GROUP BY 1
      HAVING SUM(l."estimatedCost") >= ${freeCeiling.usd} OR COUNT(*) >= ${freeCeiling.calls}
      ORDER BY 2 DESC
      LIMIT 10
    `
  ])

  const total = sumUp(rows)
  const baselineUsd = median(days.map((day) => day.usd))
  return {
    from,
    to,
    total,
    baselineUsd,
    jumped: isCostJump(total.usd, baselineUsd),
    chatCacheRatio: cacheRatio(sumUp(rows.filter((row) => row.operation === 'chat'))),
    byProvider: groupBy(rows, (row) => row.provider),
    byModel: groupBy(rows, (row) => row.model),
    byOperation: groupBy(rows, (row) => row.operation),
    byPlan: groupBy(rows, (row) => (row.paid ? 'Paying' : 'Free')),
    heavyAthletes
  }
}

const usd = (value: number) => `$${value.toFixed(2)}`
const percent = (ratio: number | null) => (ratio === null ? 'none' : `${Math.round(ratio * 100)}%`)

/** The report in lines of plain text: the summary first, then one block for each split. */
export function formatAiCostReport(report: AiCostReport): { subject: string; text: string } {
  const { total, baselineUsd } = report
  const day = report.from.toISOString().slice(0, 10)
  const usual = baselineUsd === null ? 'no earlier use' : `usually ${usd(baselineUsd)}`
  const block = (title: string, rows: [string, AiCostTotals][]) => [
    '',
    title,
    ...rows
      .slice(0, 10)
      .map(
        ([name, totals]) =>
          `- ${name}: ${usd(totals.usd)}, ${totals.calls} calls, ${percent(cacheRatio(totals))} from cache`
      )
  ]
  const overLimit = total.usd >= appDailyCostLimit()

  return {
    subject: `${report.jumped ? 'Warning: ' : ''}AI cost ${usd(total.usd)} on ${day} (${usual})`,
    text: [
      `${usd(total.usd)} in the 24 hours from ${report.from.toISOString().slice(0, 16)} UTC, ${usual}.`,
      `From cache: ${percent(cacheRatio(total))} of the input, chat ${percent(report.chatCacheRatio)}.`,
      `${total.calls} calls, ${total.failed} failed.`,
      ...(report.jumped ? ['This is far above the usual cost.'] : []),
      ...(overLimit
        ? [`The daily limit of ${usd(appDailyCostLimit())} is reached: AI calls are refused.`]
        : []),
      ...block('By provider', report.byProvider),
      ...block('By model', report.byModel),
      ...block('By job', report.byOperation),
      ...block('By plan', report.byPlan),
      ...(report.heavyAthletes.length > 0
        ? [
            '',
            'Very heavy use',
            ...report.heavyAthletes.map(
              (athlete) => `- ${athlete.userId}: ${usd(athlete.usd)}, ${athlete.calls} calls`
            )
          ]
        : [])
    ].join('\n')
  }
}
