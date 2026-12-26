import { describe, expect, it } from 'vitest'
import { inWeightUnit } from '../../../../app/utils/weight-chart-units'
import { formatSkinTemperature } from '../../../../app/utils/metrics'

describe('inWeightUnit', () => {
  it('keeps the meaning of the target and the axis minimum when the unit changes', () => {
    const saved = inWeightUnit({ targetValue: 160, yMin: 140 }, 'Pounds')
    expect(inWeightUnit(saved, 'Kilograms')).toEqual({
      targetValue: 72.6,
      yMin: 63.5,
      unit: 'Kilograms'
    })
    expect(inWeightUnit(saved, 'Pounds')).toEqual(saved)
  })

  it('takes settings without a unit to be in the current one', () => {
    expect(inWeightUnit({ targetValue: 72, yMin: 0 }, 'Kilograms')).toEqual({
      targetValue: 72,
      yMin: 0,
      unit: 'Kilograms'
    })
  })
})

describe('formatSkinTemperature', () => {
  it('converts a change from baseline without the offset', () => {
    expect(formatSkinTemperature(1, 'Fahrenheit')).toBe('+1.8°F')
    expect(formatSkinTemperature(-0.5, 'Fahrenheit')).toBe('-0.9°F')
    expect(formatSkinTemperature(0, 'Celsius')).toMatch(/^0(\.0)?°C$/)
  })

  it('converts a sensor reading as a temperature', () => {
    expect(formatSkinTemperature(33, 'Fahrenheit')).toBe('91.4°F')
  })
})
