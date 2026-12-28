import { describe, expect, it } from 'vitest'
import { openPaceZoneEnd, paceRangeText, parsePaceText } from '../../../../app/utils/pace-input'

describe('parsePaceText', () => {
  it.each([
    ['4:10', 'PER_KM', 4],
    ['4:10,5', 'PER_KM', 1000 / 250.5],
    ['1:40', 'PER_500M', 5],
    ['4.0', 'PER_KM', 4],
    ['4,5', 'PER_MILE', 4.5]
  ] as const)('reads %s (%s)', (text, unit, speed) => {
    expect(parsePaceText(text, unit)).toBeCloseTo(speed)
  })

  it.each(['', 'fast', '4:', '4:75', '4:10/km', '1:02:03', '-4', '0', '0:00', '4,1,2'])(
    'rejects "%s"',
    (text) => {
      expect(parsePaceText(text, 'PER_KM')).toBeNull()
    }
  )
})

describe('paceRangeText', () => {
  it.each(['PER_KM', 'PER_MILE', 'PER_500M', 'PER_250M'] as const)(
    'gives ends in %s that are themselves accepted',
    (unit) => {
      const { fastest, slowest } = paceRangeText(0.3, 7, unit)
      expect(parsePaceText(fastest, unit)).toBeLessThanOrEqual(7)
      expect(parsePaceText(slowest, unit)).toBeGreaterThanOrEqual(0.3)
    }
  )

  it('writes them as min:sec', () => {
    expect(paceRangeText(0.3, 7, 'PER_KM')).toEqual({ fastest: '2:23', slowest: '55:33' })
  })
})

describe('openPaceZoneEnd', () => {
  it('names the open end of the slowest and the fastest zone', () => {
    expect(openPaceZoneEnd({ min: 0, max: 3.2 })).toEqual({ side: 'slower', mps: 3.2 })
    expect(openPaceZoneEnd({ min: 4.6, max: 20 })).toEqual({ side: 'faster', mps: 4.6 })
  })

  it('leaves a closed or empty zone alone', () => {
    expect(openPaceZoneEnd({ min: 3.2, max: 3.6 })).toBeNull()
    expect(openPaceZoneEnd({ min: 0, max: 0 })).toBeNull()
    expect(openPaceZoneEnd(undefined)).toBeNull()
  })
})
