import { describe, expect, it } from 'vitest'
import {
  chartUnitForField,
  distanceInputToKm,
  distanceInputValue,
  elevationInputToMeters,
  elevationInputValue,
  localizeChartValue,
  localizeStream
} from './display-units'

describe('inputs', () => {
  it('converts what a miles user types back to metric', () => {
    expect(distanceInputToKm(100, 'Miles')).toBe(160.934)
    expect(distanceInputValue(distanceInputToKm(100, 'Miles'), 'Miles')).toBe(100)
    expect(elevationInputToMeters(1000, 'Miles')).toBe(305)
  })

  it('keeps the stored value when the form is saved unchanged', () => {
    for (const km of [0, 5, 10, 42.195, 100, 138.7]) {
      expect(distanceInputToKm(distanceInputValue(km, 'Miles'), 'Miles', km)).toBe(km)
    }
    for (let meters = 0; meters < 5000; meters += 1) {
      expect(elevationInputToMeters(elevationInputValue(meters, 'Miles'), 'Miles', meters)).toBe(
        meters
      )
    }
  })

  it('leaves kilometre users and empty fields alone', () => {
    expect(distanceInputValue(10.55555, 'Kilometers')).toBe(10.55555)
    expect(distanceInputToKm(10.55555, 'Kilometers')).toBe(10.55555)
    expect(distanceInputToKm(undefined, 'Miles', 5)).toBeNull()
    expect(elevationInputToMeters(null, 'Miles', 5)).toBeNull()
  })
})

describe('charts', () => {
  it('turns distance into miles and height into feet', () => {
    expect(localizeChartValue(1609.344, 'm', 'Miles')).toEqual({ value: 1, unit: 'mi' })
    const height = localizeChartValue(100, chartUnitForField('m', 'altitude'), 'Miles')
    expect(height.unit).toBe('ft')
    expect(height.value).toBeCloseTo(328.08, 2)
    expect(localizeChartValue(1.609344, 'km/h', 'Miles').unit).toBe('mph')
    expect(localizeChartValue(1500, 'elevation', 'Kilometers')).toEqual({ value: 1500, unit: 'm' })
  })

  it('converts altitude and distance streams only', () => {
    expect(localizeStream('altitude', [100, null], 'm', 'Miles')).toEqual({
      data: [328.1, null],
      unit: 'ft'
    })
    expect(localizeStream('distance', [1609.344], 'm', 'Miles').data).toEqual([1])
    expect(localizeStream('watts', [200], 'W', 'Miles')).toEqual({ data: [200], unit: 'W' })
  })
})
