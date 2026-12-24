import { describe, expect, it } from 'vitest'
import { PLAN_LIMITS } from '~/utils/plan-limits'
import { QUOTA_REGISTRY, type QuotaOperation } from '../../../../server/utils/quotas/registry'

const WINDOWS: Record<keyof typeof PLAN_LIMITS, string> = {
  activity_recommendation: '1 day',
  chat: '4 hours',
  workout_analysis: '7 days',
  generate_structured_workout: '7 days',
  weekly_plan_generation: '7 days',
  nutrition_analysis: '7 days'
}

describe('limits on the pricing page', () => {
  it.each(Object.keys(WINDOWS) as (keyof typeof PLAN_LIMITS & QuotaOperation)[])(
    '%s is what the server enforces',
    (operation) => {
      for (const tier of ['free', 'supporter', 'pro'] as const) {
        const quota = QUOTA_REGISTRY[tier.toUpperCase() as Uppercase<typeof tier>][operation]
        expect(quota).toMatchObject({
          limit: PLAN_LIMITS[operation][tier],
          window: WINDOWS[operation]
        })
      }
    }
  )
})
