import { describe, expect, it } from 'vitest'

import { validateCanonicalSemantics } from '../../../shared/workout-canonical-validation'

describe('canonical semantic validation', () => {
  it('rejects implausibly fast pace targets', () => {
    const issues = validateCanonicalSemantics({
      steps: [
        {
          duration: 600,
          pace: {
            metric: 'pace',
            rangeMps: { min: 20, max: 22 },
            units: 'm/s'
          }
        }
      ]
    })
    expect(issues.some((issue) => issue.path.endsWith('.pace'))).toBe(true)
  })

  it('accepts realistic run pace targets', () => {
    const issues = validateCanonicalSemantics({
      steps: [
        {
          duration: 3600,
          pace: {
            metric: 'pace',
            rangeMps: { min: 2.2, max: 2.4 },
            units: 'm/s'
          }
        }
      ]
    })
    expect(issues).toHaveLength(0)
  })

  it.each([
    ['Swim', 0.67, 0],
    ['Swim', 0.2, 1],
    ['Walk', 0.6, 0],
    ['Hike', 0.5, 0],
    ['Run', 0.6, 1]
  ])('has its own slowest pace for a %s at %d m/s', (type, speed, count) => {
    const pace = { metric: 'pace', rangeMps: { min: speed, max: speed }, units: 'm/s' }
    expect(validateCanonicalSemantics({ steps: [{ duration: 60, pace }] }, type)).toHaveLength(
      count
    )
  })
})
