import type { Prisma, SubscriptionTier } from '@prisma/client'
import { prisma } from '../db'
import type { QuotaOperation } from './registry'
import {
  QUOTA_REGISTRY,
  mapOperationToQuota,
  quotaFeatureCode,
  quotaUsageOperations,
  resolveUpgradeForOperation
} from './registry'
import type { QuotaStatus } from '~~/app/types/quotas'
import { getUserTimezone, getStartOfDayUTC, getEndOfDayUTC } from '../date'
import { resolveEffectiveTier } from '../../../shared/effective-tier'
import { getActivePromotionalGrant } from '../partner-campaigns'

/** The tier that counts for limits: paid plan, trial and promotional grant, highest wins. */
export async function resolveEffectiveTierForUser(
  userId: string
): Promise<SubscriptionTier | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      subscriptionTier: true,
      subscriptionStatus: true,
      subscriptionPeriodEnd: true,
      trialEndsAt: true
    }
  })
  if (!user) return null

  const activeGrant = await getActivePromotionalGrant(userId)

  return resolveEffectiveTier({
    subscriptionTier: user.subscriptionTier,
    subscriptionStatus: user.subscriptionStatus,
    subscriptionPeriodEnd: user.subscriptionPeriodEnd,
    trialEndsAt: user.trialEndsAt,
    promotionalGrantTier: activeGrant?.tier ?? null
  })
}

/**
 * Persist a quota denial for analytics. Fire-and-forget — never throws.
 */
export async function recordQuotaDenial(
  userId: string,
  operation: string,
  status: Pick<QuotaStatus, 'used' | 'limit'>
): Promise<void> {
  try {
    const canonicalOp = mapOperationToQuota(operation)
    if (!canonicalOp) return

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        subscriptionTier: true,
        subscriptionStatus: true,
        subscriptionPeriodEnd: true,
        trialEndsAt: true
      }
    })
    if (!user) return

    const activeGrant = await getActivePromotionalGrant(userId)
    const tier = resolveEffectiveTier({
      subscriptionTier: user.subscriptionTier,
      subscriptionStatus: user.subscriptionStatus,
      subscriptionPeriodEnd: user.subscriptionPeriodEnd,
      trialEndsAt: user.trialEndsAt,
      promotionalGrantTier: activeGrant?.tier ?? null
    })

    await prisma.quotaDenial.create({
      data: {
        userId,
        operation: canonicalOp,
        tier,
        limit: status.limit,
        used: status.used
      }
    })
  } catch (error) {
    console.error(`Failed to record quota denial for ${operation}:`, error)
  }
}

type QuotaCheckOptions = {
  /** Read through this client, so that a check inside a transaction needs no second connection. */
  client?: Prisma.TransactionClient
  /** Allowance held by work that has started but not logged its usage yet. */
  reserved?: number
}

/**
 * Get current usage and limit status for a user and operation
 */
export async function getQuotaStatus(
  userId: string,
  operation: string,
  { client = prisma, reserved = 0 }: QuotaCheckOptions = {}
): Promise<QuotaStatus | null> {
  try {
    const canonicalOp = mapOperationToQuota(operation)
    if (!canonicalOp) return null

    const user = await client.user.findUnique({
      where: { id: userId },
      select: {
        subscriptionTier: true,
        subscriptionStatus: true,
        subscriptionPeriodEnd: true,
        trialEndsAt: true,
        timezone: true
      }
    })

    if (!user) return null

    const activeGrant = await getActivePromotionalGrant(userId, undefined, client)
    const effectiveTier = resolveEffectiveTier({
      subscriptionTier: user.subscriptionTier,
      subscriptionStatus: user.subscriptionStatus,
      subscriptionPeriodEnd: user.subscriptionPeriodEnd,
      trialEndsAt: user.trialEndsAt,
      promotionalGrantTier: activeGrant?.tier ?? null
    })

    const quotaDef = QUOTA_REGISTRY[effectiveTier][canonicalOp]

    if (!quotaDef) return null

    const timezone = user.timezone || 'UTC'
    const isCalendarReset = quotaDef.resetType === 'CALENDAR'

    // Calculate usage within the window
    const operations = quotaUsageOperations(operation)
    let usageCount: any[]

    if (isCalendarReset) {
      const startOfToday = getStartOfDayUTC(timezone)
      usageCount = await client.$queryRaw`
        SELECT COUNT(*)::int as count, MIN("createdAt") as "firstUsedAt"
        FROM "LlmUsage"
        WHERE "userId" = ${userId}
          AND "operation" = ANY(${operations})
          AND "success" = true
          AND "counted" = true
          AND "createdAt" >= ${startOfToday}
      `
    } else {
      usageCount = await client.$queryRaw`
        SELECT COUNT(*)::int as count, MIN("createdAt") as "firstUsedAt"
        FROM "LlmUsage"
        WHERE "userId" = ${userId}
          AND "operation" = ANY(${operations})
          AND "success" = true
          AND "counted" = true
          AND "createdAt" >= NOW() - CAST(${quotaDef.window} AS interval)
      `
    }

    const used = (usageCount[0]?.count || 0) + reserved
    const remaining = Math.max(0, quotaDef.limit - used)

    // Estimate reset time
    let resetsAt = null
    if (isCalendarReset) {
      // For calendar reset, it resets at midnight tonight in user's timezone
      resetsAt = getEndOfDayUTC(timezone)
    } else if (used > 0 && usageCount[0]?.firstUsedAt) {
      const firstUsedAt = new Date(usageCount[0].firstUsedAt)
      resetsAt = new Date(firstUsedAt.getTime() + parseIntervalToMs(quotaDef.window))
    }

    const upgrade = resolveUpgradeForOperation(operation, effectiveTier)

    return {
      operation,
      allowed: quotaDef.enforcement === 'MEASURE' || used < quotaDef.limit,
      used,
      limit: quotaDef.limit,
      remaining,
      window: isCalendarReset ? 'calendar day' : quotaDef.window,
      resetsAt,
      enforcement: quotaDef.enforcement,
      nextTier: upgrade?.nextTier ?? null,
      nextTierLimit: upgrade?.nextTierLimit ?? null
    }
  } catch (error) {
    console.error(`Failed to get quota status for ${operation}:`, error)
    // Return a dummy "allowed" status on error so we don't break the app
    return {
      operation,
      allowed: true,
      used: 0,
      limit: 0,
      remaining: 0,
      window: 'error',
      resetsAt: null,
      enforcement: 'MEASURE'
    }
  }
}

/**
 * Check if a user is allowed to perform an operation and throw if not
 */
export async function checkQuota(
  userId: string,
  operation: string,
  options: QuotaCheckOptions = {}
): Promise<QuotaStatus> {
  const status = await getQuotaStatus(userId, operation, options)

  if (!status) {
    // If no quota defined, we allow it but log it
    return {
      operation,
      allowed: true,
      used: 0,
      limit: Infinity,
      remaining: Infinity,
      window: 'none',
      resetsAt: null,
      enforcement: 'MEASURE'
    }
  }

  if (!status.allowed && status.enforcement === 'STRICT') {
    void recordQuotaDenial(userId, operation, status)

    const error = new Error(
      `Quota exceeded for ${operation}. Upgrade your plan for higher limits.`
    ) as Error & {
      statusCode?: number
      statusMessage?: string
      data?: Record<string, unknown>
      quotaExceeded?: boolean
    }
    error.statusCode = 429
    error.statusMessage = `Quota exceeded for ${operation}. Upgrade your plan for higher limits.`
    error.data = buildQuotaErrorPayload(status)
    error.quotaExceeded = true
    throw error
  }

  return status
}

export function isQuotaExceededError(error: unknown): boolean {
  return (error as { quotaExceeded?: boolean } | null)?.quotaExceeded === true
}

/**
 * Seconds until the allowance refills, for the `Retry-After` header.
 * Null when the reset time is unknown or already in the past.
 */
export function quotaRetryAfterSeconds(
  resetsAt: Date | string | null | undefined,
  now: Date = new Date()
): number | null {
  if (!resetsAt) return null
  const reset = new Date(resetsAt)
  if (Number.isNaN(reset.getTime())) return null
  const seconds = Math.ceil((reset.getTime() - now.getTime()) / 1000)
  return seconds > 0 ? seconds : null
}

/**
 * The 429 body contract shared with API clients: what was limited, how much of
 * the allowance was used, when it comes back, and which tier lifts it. Clients
 * must never have to parse English copy to build a plan-limit state.
 */
export function buildQuotaErrorPayload(status: QuotaStatus): Record<string, unknown> {
  const retryAfterSeconds = quotaRetryAfterSeconds(status.resetsAt)

  return {
    code: 'QUOTA_EXCEEDED',
    operation: status.operation,
    feature: quotaFeatureCode(status.operation),
    limit: status.limit,
    used: status.used,
    remaining: status.remaining,
    window: status.window,
    resetsAt: status.resetsAt instanceof Date ? status.resetsAt.toISOString() : status.resetsAt,
    retryAfterSeconds,
    requiredTier: status.nextTier ?? null,
    requiredTierLimit: status.nextTierLimit ?? null,
    // Retained for existing consumers that branch on this flag.
    quotaExceeded: true
  }
}

/**
 * Helper to convert PG interval strings to ms (basic support)
 */
function parseIntervalToMs(interval: string): number {
  const parts = interval.split(' ')
  if (parts.length < 2) return 0
  const value = parseInt(parts[0] || '0')
  const unit = (parts[1] || '').toLowerCase()

  if (unit.includes('hour')) return value * 60 * 60 * 1000
  if (unit.includes('day')) return value * 24 * 60 * 60 * 1000
  if (unit.includes('week')) return value * 7 * 24 * 60 * 60 * 1000
  if (unit.includes('month')) return value * 30 * 24 * 60 * 60 * 1000

  return value * 60 * 1000 // default to minutes
}

/**
 * Get all quota statuses for a user
 */
export async function getQuotaSummary(userId: string): Promise<QuotaStatus[]> {
  try {
    const effectiveTier = await resolveEffectiveTierForUser(userId)
    if (!effectiveTier) return []

    const ops = Object.keys(QUOTA_REGISTRY[effectiveTier]) as QuotaOperation[]

    // Use a race to ensure we don't hang forever if DB is slow
    const results = await promiseTimeout(
      Promise.all(ops.map((op) => getQuotaStatus(userId, op))),
      5000 // 5 second timeout for summary
    )

    return (results || []).filter((r): r is QuotaStatus => r !== null)
  } catch (err) {
    console.error('getQuotaSummary failed:', err)
    return []
  }
}

function promiseTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  const timeout = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new Error('Quota summary request timed out')), ms)
  })
  return Promise.race([promise, timeout])
}
