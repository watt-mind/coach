import { describe, expect, it } from 'vitest'
import { formatSportZones } from '../../../../server/utils/sport-zones-prompt'

describe('formatSportZones', () => {
  it.each([
    // Intervals.icu ends the last zone at 999% of the threshold
    ['Swim', 1.2, 11.988, 'faster than 1:23/100m'],
    ['Run', 1.9, 18.981, 'faster than 8:46/km'],
    ['Run', 4, null, 'faster than 4:10/km'],
    ['Run', 4, 5, '4:10/km to 3:20/km']
  ])('gives a %s zone from %s to %s m/s as "%s"', (type, min, max, expected) => {
    const text = formatSportZones({ paceZones: [{ name: 'Z5', min, max }] }, { type })
    expect(text).toContain(`- Z5: ${expected}\n`)
  })
})
