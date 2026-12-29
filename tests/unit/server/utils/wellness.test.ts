import { describe, expect, it } from 'vitest'
import { getCanonicalWellnessStress } from '../../../../server/utils/wellness'

describe('getCanonicalWellnessStress', () => {
  it('ignores non-subjective Garmin stress for coach subjective-stress prompts', () => {
    expect(
      getCanonicalWellnessStress({
        stress: 10,
        lastSource: 'garmin',
        rawJson: {
          averageStressLevel: 29
        }
      })
    ).toBeNull()
  })

  it('maps Intervals categorical stress from raw payload into the 1-10 prompt scale', () => {
    expect(
      getCanonicalWellnessStress({
        stress: 10,
        lastSource: 'intervals',
        rawJson: {
          stress: 2
        }
      })
    ).toBe(4)
  })
})

it('keeps a stress correction when Garmin later updates HRV', async () => {
  const { getCanonicalWellnessStress } = await import('../../../../server/utils/wellness')
  const day = {
    stress: 9,
    lastSource: 'garmin',
    history: [
      { source: 'manual_edit', changes: { stress: { old: null, new: 9 } } },
      { source: 'garmin', changes: { hrv: { old: 60, new: 63 } } }
    ]
  }
  expect(getCanonicalWellnessStress(day)).toBe(9)
})
