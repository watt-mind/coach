import { describe, expect, it } from 'vitest'
import {
  convertPaceSeconds,
  isPaceSport,
  getPaceUnitLabel,
  formatActivityPace
} from '../../../../app/utils/metrics'

describe('convertPaceSeconds', () => {
  it('turns a per-km pace difference into per-mile seconds, keeping its sign', () => {
    expect(convertPaceSeconds(30, 'Miles')).toBeCloseTo(48.3, 1)
    expect(convertPaceSeconds(-30, 'Miles')).toBeCloseTo(-48.3, 1)
    expect(convertPaceSeconds(30, 'Kilometers')).toBe(30)
  })
})

it.each(['Row', 'Indoor Rowing', 'Rowing'])('reads %s in 500 m splits', (sport) => {
  expect(isPaceSport(sport)).toBe(true)
  expect(getPaceUnitLabel('Miles', sport)).toBe('/500m')
  expect(formatActivityPace(240, 'Miles', sport)).toBe('2:00/500m')
  expect(convertPaceSeconds(-12, 'Kilometers', sport)).toBe(-6)
})
