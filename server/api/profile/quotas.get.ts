import { requireAuth } from '../../utils/auth-guard'
import { getQuotaSummary, resolveEffectiveTierForUser } from '../../utils/quotas/engine'
import {
  getNextTier,
  quotaFeatureCode,
  resolveUpgradeForOperation
} from '../../utils/quotas/registry'
import { isTrialActive } from '../../../shared/effective-tier'
import type { SubscriptionTier } from '@prisma/client'
import type { QuotaStatus } from '~~/app/types/quotas'

function enrichQuotasWithNextTier(
  quotas: QuotaStatus[],
  effectiveTier: SubscriptionTier
): QuotaStatus[] {
  const nextTier = getNextTier(effectiveTier)
  if (!nextTier) return quotas

  return quotas.map((quota) => {
    // Only surface an upgrade that actually raises this operation's limit.
    const upgrade = resolveUpgradeForOperation(quota.operation, effectiveTier)
    return {
      ...quota,
      // Same feature codes the 429 payload uses, so clients keep one mapping.
      feature: quotaFeatureCode(quota.operation),
      nextTier: upgrade?.nextTier ?? nextTier,
      nextTierLimit: upgrade?.nextTierLimit ?? null
    }
  })
}

defineRouteMeta({
  openAPI: {
    tags: ['Profile'],
    summary: 'Get user LLM quotas',
    description:
      'Returns the current usage and limits for LLM operations based on the user subscription tier.',
    responses: {
      200: {
        description: 'Success',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                tier: { type: 'string' },
                quotas: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      operation: { type: 'string' },
                      allowed: { type: 'boolean' },
                      used: { type: 'integer' },
                      limit: { type: 'integer' },
                      remaining: { type: 'integer' },
                      window: { type: 'string' },
                      resetsAt: { type: 'string', format: 'date-time' },
                      enforcement: { type: 'string' }
                    }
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
  // Session-only auth kept this endpoint unreachable from the mobile app, which
  // authenticates with an OAuth bearer token — so the app had no way to warn an
  // athlete before an allowance ran out.
  const authUser = await requireAuth(event, ['profile:read'])
  const userId = authUser.id

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      subscriptionTier: true,
      subscriptionStatus: true,
      subscriptionPeriodEnd: true,
      trialEndsAt: true
    }
  })

  const effectiveTier = await resolveEffectiveTierForUser(userId)
  if (!user || !effectiveTier) {
    throw createError({ statusCode: 404, message: 'User not found' })
  }

  // Clients show every entry as a limit, so allowances that are only measured stay out.
  const quotas = (await getQuotaSummary(userId)).filter((quota) => quota.enforcement === 'STRICT')
  const enrichedQuotas = enrichQuotasWithNextTier(quotas, effectiveTier)

  return {
    tier: user.subscriptionTier,
    trialEndsAt: user.trialEndsAt,
    isTrialActive: isTrialActive(user),
    showQuotaMeter: user.subscriptionTier === 'FREE',
    effectiveTier,
    quotas: enrichedQuotas
  }
})
