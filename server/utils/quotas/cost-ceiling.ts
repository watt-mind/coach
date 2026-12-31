import { createError } from 'h3'
import type { Prisma, SubscriptionTier } from '@prisma/client'
import { prisma } from '../db'
import { buildQuotaErrorPayload, resolveEffectiveTierForUser } from './engine'

/**
 * Ceilings on what AI calls may cost in 24 hours. They catch loops and extreme use, also where a
 * feature has no allowance of its own, and sit far above any use seen so far. Every model call
 * counts here, failed ones included.
 */
const DAY_MS = 24 * 60 * 60 * 1000

export const ATHLETE_DAILY_CEILINGS: Record<SubscriptionTier, { usd: number; calls: number }> = {
  FREE: { usd: 2, calls: 500 },
  SUPPORTER: { usd: 4, calls: 1500 },
  PRO: { usd: 8, calls: 4000 }
}

/**
 * Leaves out `LlmUsage` rows that repeat another row or stand for no call to a model: routing by
 * rules, and the start of a chat turn whose answer has its own row. Until v0.5.35 each answer was
 * also logged as a successful `chat_attempt`. `ai-cost-report.ts` has the same rule in SQL.
 */
const MODEL_CALLS = {
  provider: { not: 'internal' },
  NOT: {
    success: true,
    OR: [{ operation: 'chat_attempt' }, { operation: 'chat_turn_start', promptTokens: null }]
  }
} satisfies Prisma.LlmUsageWhereInput

export const AI_CEILING_MESSAGE = 'Too many AI requests in the last 24 hours. Try again later.'

const TOTAL_CACHE_MS = 60_000
let total: { usd: number; readAt: number } | null = null

/** What the whole app may spend in 24 hours. Athletes on a paid plan get twice as far. */
export function appDailyCostLimit(): number {
  const configured = Number(process.env.AI_DAILY_COST_LIMIT_USD)
  return configured > 0 ? configured : 15
}

async function readAppCost(client: Prisma.TransactionClient, since: Date): Promise<number> {
  if (total && Date.now() - total.readAt < TOTAL_CACHE_MS) return total.usd
  const { _sum } = await client.llmUsage.aggregate({
    where: { createdAt: { gte: since } },
    _sum: { estimatedCost: true }
  })
  total = { usd: _sum.estimatedCost ?? 0, readAt: Date.now() }
  return total.usd
}

export function resetAppCostCache() {
  total = null
}

async function findReachedCeiling(userId: string | undefined, client: Prisma.TransactionClient) {
  const since = new Date(Date.now() - DAY_MS)
  const appLimit = appDailyCostLimit()
  const appCost = await readAppCost(client, since)
  const athlete =
    userId &&
    (await client.llmUsage.aggregate({
      where: { userId, createdAt: { gte: since }, ...MODEL_CALLS },
      _sum: { estimatedCost: true },
      _count: true
    }))
  const usd = (athlete && athlete._sum.estimatedCost) || 0
  const calls = (athlete && athlete._count) || 0
  const reaches = (ceiling: { usd: number; calls: number }) =>
    usd >= ceiling.usd || calls >= ceiling.calls

  if (appCost < appLimit && !reaches(ATHLETE_DAILY_CEILINGS.FREE)) return null

  // Only now does the plan matter, so that ordinary calls don't look it up.
  const tier = (userId && (await resolveEffectiveTierForUser(userId, client))) || 'FREE'
  if (appCost >= (tier === 'FREE' ? appLimit : appLimit * 2)) return { scope: 'app', calls }
  return reaches(ATHLETE_DAILY_CEILINGS[tier]) ? { scope: 'athlete', calls } : null
}

/** The ceiling that the athlete or the whole app has reached. None when it can't be read. */
export async function readReachedCeiling(
  userId: string | undefined,
  client: Prisma.TransactionClient = prisma
) {
  try {
    return await findReachedCeiling(userId, client)
  } catch (error) {
    console.error('[AI Cost] Failed to read the ceilings:', error)
    return null
  }
}

/** Throws the 429 of a used-up allowance when the athlete or the whole app has reached a ceiling. */
export async function assertBelowCostCeiling(
  userId: string | undefined,
  operation: string,
  client: Prisma.TransactionClient = prisma
): Promise<void> {
  const reached = await readReachedCeiling(userId, client)
  if (!reached) return

  console.error('[AI Cost] Ceiling reached, call refused', { ...reached, userId, operation })
  const error = createError({
    statusCode: 429,
    statusMessage: AI_CEILING_MESSAGE,
    message: AI_CEILING_MESSAGE,
    data: buildQuotaErrorPayload({
      operation,
      allowed: false,
      used: reached.calls,
      limit: reached.calls,
      remaining: 0,
      window: '24 hours',
      resetsAt: null,
      enforcement: 'STRICT'
    })
  })
  throw Object.assign(error, { quotaExceeded: true, ceilingReached: true })
}

/** Unlike a used-up allowance, no larger plan lifts it. */
export function isCeilingError(error: unknown): boolean {
  return (error as { ceilingReached?: boolean } | null)?.ceilingReached === true
}
