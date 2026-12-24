import type { PricingTier } from '~/utils/pricing'

/** What a visitor compares on /pricing. A unit test keeps it equal to the server's QUOTA_REGISTRY. */
export const PLAN_LIMITS = {
  activity_recommendation: { free: 2, supporter: 5, pro: 20 },
  chat: { free: 5, supporter: 50, pro: 500 },
  workout_analysis: { free: 6, supporter: 30, pro: 150 },
  generate_structured_workout: { free: 5, supporter: 20, pro: 250 },
  weekly_plan_generation: { free: 1, supporter: 2, pro: 5 },
  nutrition_analysis: { free: 3, supporter: 20, pro: 100 }
} as const satisfies Record<string, Record<PricingTier, number>>
