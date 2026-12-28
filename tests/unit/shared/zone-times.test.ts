import { expect, it } from 'vitest'
import { calculateZoneSeconds, currentZoneTimes } from '../../../shared/zone-times'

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

it.each([
  ['zeros only, stored in zone 1', [0, 0, 0], [3, 0], null],
  ['zeros only, stored above zone 1', [0, 0, 0], [1, 2], [1, 2]],
  ['no power channel', null, [3, 0], [3, 0]]
])('reads stored power times with %s', (_name, watts, stored, expected) => {
  const zones = [
    { name: 'Z1', min: 0, max: 150 },
    { name: 'Z2', min: 151, max: 300 }
  ]
  const shown = currentZoneTimes(
    { watts, powerZoneTimes: stored },
    { powerZones: zones, isDefault: true },
    'Ride'
  )

  expect(shown.powerZoneTimes).toEqual(expected)
})
