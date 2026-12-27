import { expect, it } from 'vitest'
import { formatCadenceWithUnit } from '../../../shared/cadence'

it('counts rowing in strokes per minute', () => {
  for (const type of ['Rowing', 'VirtualRow', 'Indoor Rowing']) {
    expect(formatCadenceWithUnit(28, type)).toBe('28 spm')
  }
  expect(formatCadenceWithUnit(28, 'Ride')).toBe('28 rpm')
})

it.each(['Walk', 'Walking', 'Hike', 'Hiking', 'Nordic Walking'])(
  'labels %s cadence in steps per minute',
  (type) => {
    expect(formatCadenceWithUnit(108, type)).toBe('108 spm')
  }
)
