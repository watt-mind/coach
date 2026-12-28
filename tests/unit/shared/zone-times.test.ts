import { expect, it } from 'vitest'
import { calculateZoneSeconds } from '../../../shared/zone-times'

it.each([
  [360, 720, 720],
  [1, 3600, 3600],
  [721, 720, 3600],
  [719, 720, 3595],
  [95, 100, 475],
  [94, 100, 100]
])('counts %i timestamps for %i readings as %i seconds', (count, readings, expected) => {
  const times = Array.from({ length: count }, (_, i) => i * 5)
  const zones = [{ name: 'Easy', min: 0, max: 150 }]
  expect(calculateZoneSeconds(times, Array(readings).fill(120), zones)).toEqual([expected])
})
