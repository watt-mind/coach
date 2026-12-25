import { describe, expect, it } from 'vitest'
import { parsePaceText } from '../../../../app/utils/pace-input'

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
