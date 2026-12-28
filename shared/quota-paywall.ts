import type { SubscriptionTier } from '@prisma/client'
import type { PricingTier } from '~/utils/pricing'

export type QuotaPaywallOperation =
  | 'chat'
  | 'workout_analysis'
  | 'analyze_plan_adherence'
  | 'daily_checkin'
  | 'activity_recommendation'
  | 'weekly_plan_generation'
  | 'generate_structured_workout'
  | 'athlete_profile_generation'
  | 'custom_report_generation'
  | 'unified_report_generation'
  | 'nutrition_analysis'
  | 'wellness_analysis'
  | 'meal_recommendation'
  | 'goal_suggestions'
  | 'goal_review'
  | 'chat_transcription'
  | 'chat_tts'
  | 'generate_recommendations'
  | 'nutrition_log'
  | 'score_explanations'
  | 'plan_structure'
  | 'generate_implementation_guide'
  | 'generate_workout_messages'

const TIER_RANK: Record<SubscriptionTier, number> = {
  FREE: 0,
  SUPPORTER: 1,
  PRO: 2
}

export function resolveRecommendedUpgradeTier(
  subscriptionTier: SubscriptionTier = 'FREE'
): PricingTier | undefined {
  if (subscriptionTier === 'PRO') return undefined
  if (subscriptionTier === 'SUPPORTER') return 'pro'
  return 'supporter'
}

export function hasQuotaResetPassed(
  resetsAt: Date | string | null | undefined,
  now: Date = new Date()
): boolean {
  if (!resetsAt) return false
  const resetDate = new Date(resetsAt)
  return !Number.isNaN(resetDate.getTime()) && resetDate.getTime() <= now.getTime()
}

export function tierMeetsPaidSubscription(tier: SubscriptionTier): boolean {
  return TIER_RANK[tier] > TIER_RANK.FREE
}
