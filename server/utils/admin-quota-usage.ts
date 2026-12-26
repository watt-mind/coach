import type { SubscriptionStatus, SubscriptionTier } from '@prisma/client'
import { prisma } from './db'
import { getStartOfDayUTC } from './date'
import { QUOTA_REGISTRY, quotaUsageOperations, type QuotaOperation } from './quotas/registry'
import { resolveEffectiveTier } from '../../shared/effective-tier'
import { getHighestActivePromotionalTier } from './partner-campaigns'

interface UsageUserMeta {
  userId: string
  email: string
  name: string | null
  subscriptionTier: SubscriptionTier
  subscriptionStatus: SubscriptionStatus
  subscriptionPeriodEnd: Date | null
  trialEndsAt: Date | null
  timezone: string | null
}

interface RollingUsageRow extends UsageUserMeta {
  operation: string
  used: number
}

interface CalendarUsageRow extends UsageUserMeta {
  operation: string
  createdAt: Date
}

export interface AdminQuotaNearLimitGroup {
  tier: SubscriptionTier
  operation: QuotaOperation
  limit: number
  window: string
  users: Array<{ userId: string; email: string; name: string | null; used: number }>
}

const VALID_DB_TIERS: SubscriptionTier[] = ['FREE', 'SUPPORTER', 'PRO']

/**
 * Evaluates current LLM quota usage against each user's effective tier and reset boundary
 * (rolling window or user-timezone calendar day) using one batched SQL query per distinct window.
 */
export async function getAdminQuotaNearLimits(options?: {
  showAll?: boolean
  now?: Date
}): Promise<AdminQuotaNearLimitGroup[]> {
  const showAll = Boolean(options?.showAll)
  const now = options?.now ?? new Date()

  const operations = Object.keys(QUOTA_REGISTRY.FREE) as QuotaOperation[]
  const usageByOperation = new Map<
    QuotaOperation,
    Map<string, { meta: UsageUserMeta; used: number }>
  >()
  const allUserIds = new Set<string>()

  const rollingGroups = new Map<
    string,
    { usageOps: string[]; opByUsageOp: Map<string, QuotaOperation[]> }
  >()
  const calendarUsageOps: string[] = []
  const calendarOpByUsageOp = new Map<string, QuotaOperation[]>()

  for (const op of operations) {
    const def = QUOTA_REGISTRY.FREE[op]
    if (!def) continue
    const usageOps = quotaUsageOperations(op)

    if (def.resetType === 'CALENDAR') {
      for (const usageOp of usageOps) {
        if (!calendarUsageOps.includes(usageOp)) calendarUsageOps.push(usageOp)
        const list = calendarOpByUsageOp.get(usageOp) ?? []
        list.push(op)
        calendarOpByUsageOp.set(usageOp, list)
      }
    } else {
      let group = rollingGroups.get(def.window)
      if (!group) {
        group = { usageOps: [], opByUsageOp: new Map() }
        rollingGroups.set(def.window, group)
      }
      for (const usageOp of usageOps) {
        if (!group.usageOps.includes(usageOp)) group.usageOps.push(usageOp)
        const list = group.opByUsageOp.get(usageOp) ?? []
        list.push(op)
        group.opByUsageOp.set(usageOp, list)
      }
    }
  }

  const addUsage = (op: QuotaOperation, meta: UsageUserMeta, amount: number) => {
    let userMap = usageByOperation.get(op)
    if (!userMap) {
      userMap = new Map()
      usageByOperation.set(op, userMap)
    }
    const existing = userMap.get(meta.userId)
    if (existing) {
      existing.used += amount
    } else {
      userMap.set(meta.userId, { meta, used: amount })
      allUserIds.add(meta.userId)
    }
  }

  const rollingEntries = Array.from(rollingGroups.entries())
  const [calendarRows, ...rollingResults] = await Promise.all([
    calendarUsageOps.length > 0
      ? prisma.$queryRaw<CalendarUsageRow[]>`
          SELECT
            u.id as "userId",
            u.email,
            u.name,
            u."subscriptionTier",
            u."subscriptionStatus",
            u."subscriptionPeriodEnd",
            u."trialEndsAt",
            u.timezone,
            l.operation,
            l."createdAt"
          FROM "User" u
          JOIN "LlmUsage" l ON l."userId" = u.id
          WHERE l.operation = ANY(${calendarUsageOps})
            AND l.success = true
            AND l.counted = true
            AND l."createdAt" >= NOW() - INTERVAL '48 hours'
        `
      : Promise.resolve([] as CalendarUsageRow[]),
    ...rollingEntries.map(
      ([window, group]) =>
        prisma.$queryRaw<RollingUsageRow[]>`
        SELECT
          u.id as "userId",
          u.email,
          u.name,
          u."subscriptionTier",
          u."subscriptionStatus",
          u."subscriptionPeriodEnd",
          u."trialEndsAt",
          u.timezone,
          l.operation,
          COUNT(l.id)::int as used
        FROM "User" u
        JOIN "LlmUsage" l ON l."userId" = u.id
        WHERE l.operation = ANY(${group.usageOps})
          AND l.success = true
          AND l.counted = true
          AND l."createdAt" >= NOW() - CAST(${window} AS interval)
        GROUP BY
          u.id,
          u.email,
          u.name,
          u."subscriptionTier",
          u."subscriptionStatus",
          u."subscriptionPeriodEnd",
          u."trialEndsAt",
          u.timezone,
          l.operation
        HAVING COUNT(l.id) >= 1
      `
    )
  ])

  const startOfDayCache = new Map<string, Date>()
  for (const row of calendarRows) {
    const quotaOps = calendarOpByUsageOp.get(row.operation)
    if (!quotaOps?.length) continue

    const tz = row.timezone || 'UTC'
    let startOfDay = startOfDayCache.get(tz)
    if (!startOfDay) {
      startOfDay = getStartOfDayUTC(tz, now)
      startOfDayCache.set(tz, startOfDay)
    }
    if (new Date(row.createdAt) < startOfDay) continue

    for (const op of quotaOps) {
      addUsage(op, row, 1)
    }
  }

  rollingEntries.forEach(([, group], index) => {
    const rows = rollingResults[index] ?? []
    for (const row of rows) {
      const quotaOps = group.opByUsageOp.get(row.operation)
      if (!quotaOps?.length) continue
      const count = Number(row.used)
      for (const op of quotaOps) {
        addUsage(op, row, count)
      }
    }
  })

  const promotionalTierByUser = new Map<string, SubscriptionTier | null>()
  if (allUserIds.size > 0) {
    const redemptions = await prisma.partnerCampaignRedemption.findMany({
      where: {
        userId: { in: Array.from(allUserIds) },
        endsAt: { gt: now }
      },
      select: {
        userId: true,
        grantedTier: true,
        endsAt: true
      }
    })

    const grouped = new Map<string, Array<{ grantedTier: SubscriptionTier; endsAt: Date }>>()
    for (const r of redemptions) {
      const list = grouped.get(r.userId) ?? []
      list.push({ grantedTier: r.grantedTier, endsAt: r.endsAt })
      grouped.set(r.userId, list)
    }

    for (const [userId, list] of grouped.entries()) {
      promotionalTierByUser.set(userId, getHighestActivePromotionalTier(list, now))
    }
  }

  const effectiveTierCache = new Map<string, SubscriptionTier>()
  const getEffectiveTier = (meta: UsageUserMeta): SubscriptionTier => {
    const cached = effectiveTierCache.get(meta.userId)
    if (cached) return cached

    const resolved = resolveEffectiveTier({
      subscriptionTier: meta.subscriptionTier,
      subscriptionStatus: meta.subscriptionStatus,
      subscriptionPeriodEnd: meta.subscriptionPeriodEnd,
      trialEndsAt: meta.trialEndsAt,
      promotionalGrantTier: promotionalTierByUser.get(meta.userId) ?? null,
      now
    })
    effectiveTierCache.set(meta.userId, resolved)
    return resolved
  }

  const results: AdminQuotaNearLimitGroup[] = []

  for (const tier of VALID_DB_TIERS) {
    const tierQuotas = QUOTA_REGISTRY[tier]

    for (const [opKey, def] of Object.entries(tierQuotas)) {
      if (!def) continue
      const op = opKey as QuotaOperation
      const userMap = usageByOperation.get(op)
      if (!userMap || userMap.size === 0) continue

      const threshold = showAll ? 1 : Math.max(1, Math.floor(def.limit * 0.8))

      const nearLimitUsers = Array.from(userMap.values())
        .filter((entry) => getEffectiveTier(entry.meta) === tier && entry.used >= threshold)
        .sort((a, b) => b.used - a.used)
        .map((entry) => ({
          userId: entry.meta.userId,
          email: entry.meta.email,
          name: entry.meta.name,
          used: entry.used
        }))

      if (nearLimitUsers.length > 0) {
        results.push({
          tier,
          operation: op,
          limit: def.limit,
          window: def.resetType === 'CALENDAR' ? 'calendar day' : def.window,
          users: nearLimitUsers
        })
      }
    }
  }

  return results
}

export function countUniqueNearLimitUsers(groups: AdminQuotaNearLimitGroup[]): number {
  const uniqueIds = new Set<string>()
  for (const group of groups) {
    for (const user of group.users) {
      uniqueIds.add(user.userId)
    }
  }
  return uniqueIds.size
}
