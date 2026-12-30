import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { formatDietaryRestrictions } from '../../../../server/utils/nutrition/dietary-restrictions'

describe('health rules in the prompts (CW-1642)', () => {
  it.each([
    ['trigger/analyze-nutrition.ts', 'NUTRITION_SAFETY_RULES'],
    ['trigger/analyze-last-3-nutrition.ts', 'NUTRITION_SAFETY_RULES'],
    ['trigger/analyze-last-7-nutrition.ts', 'NUTRITION_SAFETY_RULES'],
    ['server/api/scores/nutrition-trends-explanation.post.ts', 'NUTRITION_SAFETY_RULES'],
    ['trigger/generate-custom-report.ts', 'NUTRITION_SAFETY_RULES'],
    ['trigger/generate-weekly-report.ts', 'HEALTH_SAFETY_RULES'],
    ['trigger/generate-implementation-guide.ts', 'HEALTH_SAFETY_RULES'],
    ['trigger/suggest-goals.ts', 'HEALTH_SAFETY_RULES'],
    ['trigger/review-goals.ts', 'HEALTH_SAFETY_RULES'],
    ['server/api/plans/initialize.post.ts', 'HEALTH_SAFETY_RULES'],
    ['trigger/generate-structured-workout.ts', 'SESSION_SAFETY_RULES'],
    ['trigger/adjust-structured-workout.ts', 'ADJUSTED_SESSION_SAFETY_RULES'],
    ['trigger/generate-score-explanations.ts', 'NUTRITION_SAFETY_RULES'],
    ['trigger/generate-workout-messages.ts', 'SESSION_SAFETY_RULES']
  ])('%s has them', (file, rules) => {
    expect(readFileSync(file, 'utf8').split('\n').slice(1).join('\n')).toMatch(
      new RegExp(`\\$\\{[^}]*${rules}\\}`)
    )
  })

  it('names what the athlete cannot eat', () => {
    expect(formatDietaryRestrictions({ foodAllergies: ['PEANUTS'], dietaryProfile: [] })).toBe(
      '\n### Dietary Restrictions (never suggest food against these)\n- Food allergies: PEANUTS\n'
    )
    expect(formatDietaryRestrictions(null)).toBe('')
  })
})
