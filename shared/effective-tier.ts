import type { SubscriptionStatus, SubscriptionTier } from '@prisma/client'

export type EffectiveTierSource = 'FREE' | 'TRIAL' | 'SUBSCRIPTION' | 'PROMOTIONAL'

export type EffectiveTierInput = {
  subscriptionTier: SubscriptionTier
  subscriptionStatus: SubscriptionStatus
  subscriptionPeriodEnd: Date | null
  trialEndsAt?: Date | null
  promotionalGrantTier?: SubscriptionTier | null
  now?: Date
}

const TIER_RANK: Record<SubscriptionTier, number> = {
  FREE: 0,
  SUPPORTER: 1,
  PRO: 2
}

export function maxSubscriptionTier(
  left: SubscriptionTier,
  right: SubscriptionTier
): SubscriptionTier {
  return TIER_RANK[left] >= TIER_RANK[right] ? left : right
}

type PaidPlanInput = Pick<
  EffectiveTierInput,
  'subscriptionStatus' | 'subscriptionPeriodEnd' | 'now'
>

/** A running plan, lifetime access, or an ended plan that is paid until a later date. */
function hasRunningPlan({
  subscriptionStatus,
  subscriptionPeriodEnd,
  now = new Date()
}: PaidPlanInput): boolean {
  return (
    subscriptionStatus === 'ACTIVE' ||
    subscriptionStatus === 'CONTRIBUTOR' ||
    Boolean(subscriptionPeriodEnd && now < new Date(subscriptionPeriodEnd))
  )
}

/**
 * Whether the signup trial is what gives the user access. `trialEndsAt` stays set when a user
 * subscribes, so a later date alone does not mean that the trial is running.
 */
export function isTrialActive(
  input: PaidPlanInput & Pick<EffectiveTierInput, 'subscriptionTier' | 'trialEndsAt'>
): boolean {
  const now = input.now ?? new Date()
  return (
    input.subscriptionTier === 'FREE' &&
    !hasRunningPlan(input) &&
    Boolean(input.trialEndsAt && new Date(input.trialEndsAt) > now)
  )
}

export function resolveEffectiveTier(input: EffectiveTierInput): SubscriptionTier {
  let effectiveTier: SubscriptionTier = 'FREE'

  if (input.subscriptionStatus === 'CONTRIBUTOR') {
    effectiveTier = 'PRO'
  } else if (hasRunningPlan(input)) {
    effectiveTier = input.subscriptionTier
  } else if (isTrialActive(input)) {
    effectiveTier = 'SUPPORTER'
  }

  if (input.promotionalGrantTier) {
    effectiveTier = maxSubscriptionTier(effectiveTier, input.promotionalGrantTier)
  }

  return effectiveTier
}

/**
 * Whether the user still has at least Supporter access when the signup trial ends, from a plan or a
 * promotional grant that lasts longer. Then nobody should tell them that their access ends.
 */
export function keepsAccessAfterTrial({
  trialEndsAt,
  promotionalGrant,
  ...plan
}: Omit<EffectiveTierInput, 'now' | 'promotionalGrantTier'> & {
  promotionalGrant?: { tier: SubscriptionTier; endsAt: Date | string } | null
}): boolean {
  if (!trialEndsAt) return false
  const now = new Date(trialEndsAt)
  const hasGrant = promotionalGrant && new Date(promotionalGrant.endsAt) > now
  const promotionalGrantTier = hasGrant ? promotionalGrant.tier : null
  return tierMeetsMinimum(resolveEffectiveTier({ ...plan, promotionalGrantTier, now }), 'SUPPORTER')
}

export function tierMeetsMinimum(tier: SubscriptionTier, minimumTier: SubscriptionTier): boolean {
  return TIER_RANK[tier] >= TIER_RANK[minimumTier]
}
