import { requireAuth } from '../../utils/auth-guard'
import { readReachedCeiling } from '../../utils/quotas/cost-ceiling'
import { getQuotaSummary } from '../../utils/quotas/engine'
import { resolveConfiguredEffectiveTier } from '../../utils/entitlements'
import { getActivePromotionalGrant } from '../../utils/partner-campaigns'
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

  return quotas.map((quota) => {
    // Only surface an upgrade that actually raises this operation's limit.
    const upgrade = nextTier ? resolveUpgradeForOperation(quota.operation, effectiveTier) : null
    return {
      ...quota,
      // Same feature codes the 429 payload uses, so clients keep one mapping.
      feature: quotaFeatureCode(quota.operation),
      nextTier: upgrade?.nextTier ?? null,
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
                aiCeilingReached: {
                  type: 'boolean',
                  description: 'AI calls are refused for now, whatever the allowances say'
                },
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
      trialEndsAt: true,
      timezone: true
    }
  })

  if (!user) {
    throw createError({ statusCode: 404, message: 'User not found' })
  }

  const activeGrant = await getActivePromotionalGrant(userId)
  const effectiveTier = resolveConfiguredEffectiveTier({
    subscriptionTier: user.subscriptionTier,
    subscriptionStatus: user.subscriptionStatus,
    subscriptionPeriodEnd: user.subscriptionPeriodEnd,
    trialEndsAt: user.trialEndsAt,
    promotionalGrantTier: activeGrant?.tier ?? null
  })

  // Clients show every entry as a limit, so allowances that are only measured stay out.
  let quotas: QuotaStatus[]
  try {
    quotas = await getQuotaSummary(userId, {
      enforcement: 'STRICT',
      throwOnError: true,
      preloaded: {
        effectiveTier,
        timezone: user.timezone || 'UTC'
      }
    })
  } catch (error: any) {
    if (error?.statusCode) throw error
    throw createError({
      statusCode: 503,
      message: 'Quota information is temporarily unavailable'
    })
  }
  const enrichedQuotas = enrichQuotasWithNextTier(quotas, effectiveTier)

  return {
    tier: user.subscriptionTier,
    trialEndsAt: user.trialEndsAt,
    isTrialActive: isTrialActive(user),
    showQuotaMeter: user.subscriptionTier === 'FREE',
    effectiveTier,
    aiCeilingReached: (await readReachedCeiling(userId)) !== null,
    quotas: enrichedQuotas
  }
})
