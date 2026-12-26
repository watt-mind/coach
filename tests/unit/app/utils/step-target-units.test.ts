import { describe, expect, it } from 'vitest'

import { isWidenedValue } from '../../../../app/utils/step-target-units'

describe('isWidenedValue', () => {
  const range = (start: number, end: number, extra = {}) => ({ range: { start, end }, ...extra })

  it.each([
    ['the old widening', range(0.88, 0.92, { units: '%' }), true],
    ['an entered range', range(0.88, 0.92, { units: '%', ramp: false }), false],
    ['a narrower range', range(0.9, 0.92, { units: '%' }), false],
    ['speeds', range(3, 3.04, { units: 'm/s' }), false],
    ['watts', range(200, 200.04, { units: 'w' }), false],
    [
      'a pace stored with its share',
      range(3.52, 3.68, { units: 'm/s', relativeToThreshold: { min: 0.88, max: 0.92 } }),
      true
    ]
  ])('%s: %#', (_name, target, expected) => {
    expect(isWidenedValue(target)).toBe(expected)
  })

  it('knows a widened rest, which was saved as no ramp', () => {
    expect(isWidenedValue(range(0.48, 0.52, { ramp: false }), 'Rest')).toBe(true)
  })
})
