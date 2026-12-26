import { describe, expect, it } from 'vitest'
import { withoutPlannedWorkout } from '../../../../server/utils/recommendation-guardrails'

describe('advice for a day without a planned workout', () => {
  const ride = { new_type: 'Ride' }

  it.each([
    ['proceed', undefined, 'rest'],
    ['proceed', ride, 'modify'],
    ['modify', undefined, 'modify'],
    ['modify', { new_type: 'Rest' }, 'rest'],
    ['rest', ride, 'rest']
  ])('stores %s with %o as %s', (recommendation, suggested, stored) => {
    const advice = withoutPlannedWorkout({
      recommendation,
      planned_workout: { title: 'Run' },
      suggested_modifications: suggested
    })

    expect(advice.recommendation).toBe(stored)
    expect(advice).not.toHaveProperty('planned_workout')
    if (stored === 'rest') expect(advice.suggested_modifications).toBeUndefined()
  })
})
