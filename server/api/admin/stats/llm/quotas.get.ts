import { defineEventHandler, createError, getQuery } from 'h3'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import {
  QUOTA_REGISTRY,
  quotaUsageOperations,
  type QuotaOperation
} from '../../../../utils/quotas/registry'
import { getStartOfDayUTC } from '../../../../utils/date'
import { resolveEffectiveTier } from '../../../../../shared/effective-tier'
import { getHighestActivePromotionalTier } from '../../../../utils/partner-campaigns'
import type { SubscriptionStatus, SubscriptionTier } from '@prisma/client'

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
  used: number
}

interface CalendarUsageRow extends UsageUserMeta {
  createdAt: Date
}

export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)

  if (!session?.user?.isAdmin) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  const query = getQuery(event)
  const showAll = query.all === 'true'
  const now = new Date()
  const validDbTiers: SubscriptionTier[] = ['FREE', 'SUPPORTER', 'PRO']

  const operations = Object.keys(QUOTA_REGISTRY.FREE) as QuotaOperation[]
  const usageByOperation = new Map<
    QuotaOperation,
    Map<string, { meta: UsageUserMeta; used: number }>
  >()
  const allUserIds = new Set<string>()

  for (const op of operations) {
    const def = QUOTA_REGISTRY.FREE[op]
    if (!def) continue

    const usageOps = quotaUsageOperations(op)
    const userMap = new Map<string, { meta: UsageUserMeta; used: number }>()

    if (def.resetType === 'CALENDAR') {
      // Calendar-day reset spans at most 48h across all IANA timezones
      const rows = await prisma.$queryRaw<CalendarUsageRow[]>`
        SELECT
          u.id as "userId",
          u.email,
          u.name,
          u."subscriptionTier",
          u."subscriptionStatus",
          u."subscriptionPeriodEnd",
          u."trialEndsAt",
          u.timezone,
          l."createdAt"
        FROM "User" u
        JOIN "LlmUsage" l ON l."userId" = u.id
        WHERE l.operation = ANY(${usageOps})
          AND l.success = true
          AND l.counted = true
          AND l."createdAt" >= NOW() - INTERVAL '48 hours'
      `

      const startOfDayCache = new Map<string, Date>()
      for (const row of rows) {
        const tz = row.timezone || 'UTC'
        let startOfDay = startOfDayCache.get(tz)
        if (!startOfDay) {
          startOfDay = getStartOfDayUTC(tz, now)
          startOfDayCache.set(tz, startOfDay)
        }
        if (new Date(row.createdAt) < startOfDay) continue

        const existing = userMap.get(row.userId)
        if (existing) {
          existing.used += 1
        } else {
          userMap.set(row.userId, { meta: row, used: 1 })
          allUserIds.add(row.userId)
        }
      }
    } else {
      const rows = await prisma.$queryRaw<RollingUsageRow[]>`
        SELECT
          u.id as "userId",
          u.email,
          u.name,
          u."subscriptionTier",
          u."subscriptionStatus",
          u."subscriptionPeriodEnd",
          u."trialEndsAt",
          u.timezone,
          COUNT(l.id)::int as used
        FROM "User" u
        JOIN "LlmUsage" l ON l."userId" = u.id
        WHERE l.operation = ANY(${usageOps})
          AND l.success = true
          AND l.counted = true
          AND l."createdAt" >= NOW() - CAST(${def.window} AS interval)
        GROUP BY
          u.id,
          u.email,
          u.name,
          u."subscriptionTier",
          u."subscriptionStatus",
          u."subscriptionPeriodEnd",
          u."trialEndsAt",
          u.timezone
        HAVING COUNT(l.id) >= 1
      `

      for (const row of rows) {
        userMap.set(row.userId, { meta: row, used: Number(row.used) })
        allUserIds.add(row.userId)
      }
    }

    usageByOperation.set(op, userMap)
  }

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

  const results: Array<{
    tier: SubscriptionTier
    operation: QuotaOperation
    limit: number
    window: string
    users: Array<{ userId: string; email: string; name: string | null; used: number }>
  }> = []

  for (const tier of validDbTiers) {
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

  return {
    nearLimits: results,
    showAll
  }
})
