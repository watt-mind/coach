import { describe, expect, it } from 'vitest'
import { agreeingTss } from '../../../../../server/utils/plans/session-intensity'

describe('agreeingTss', () => {
  it.each([
    ['far too low', 'Ride', 90, 'easy', 13, 54],
    ['far too high', 'Run', 30, 'recovery', 60, 13],
    ['zero', 'Ride', 60, 'moderate', 0, 56],
    ['intervals with easy parts', 'Ride', 60, 'very_hard', 65, 65],
    ['an easy ride with some effort', 'Ride', 60, 'easy', 50, 50],
    ['a long ride with a hard part', 'Ride', 240, 'hard', 150, 150],
    ['a test with a long warm-up', 'Ride', 75, 'very_hard', 50, 50],
    ['strength', 'Gym', 60, 'hard', 25, 25],
    ['a walk', 'Walk', 60, 'easy', 10, 10],
    ['a rest day', 'Rest', 0, 'recovery', 0, 0]
  ])('%s', (_name, type, durationMinutes, intensity, tss, expected) => {
    expect(agreeingTss({ type, durationMinutes, intensity, tss })).toBe(expected)
  })

  it('leaves an unknown load or level alone', () => {
    const ride = { type: 'Ride', durationMinutes: 90 }
    expect(agreeingTss({ ...ride, intensity: 'easy', tss: undefined })).toBeUndefined()
    expect(agreeingTss({ ...ride, tss: 13 })).toBe(13)
  })
})
