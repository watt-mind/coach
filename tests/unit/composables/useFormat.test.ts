import { describe, expect, it } from 'vitest'
import { formatDuration } from '../../../app/composables/useFormat'

describe('formatDuration', () => {
  it.each([
    [0, '-'],
    [1800, '30m'],
    [3590, '1h'],
    [3600, '1h'],
    [5400, '1h 30m'],
    [7190, '2h']
  ])('formats %i seconds as %s', (seconds, expected) => {
    expect(formatDuration(seconds)).toBe(expected)
  })
})
