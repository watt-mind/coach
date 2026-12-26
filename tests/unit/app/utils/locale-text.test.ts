import { describe, expect, it } from 'vitest'
import { localizeChartValue } from '../../../../app/utils/display-units'
import { searchKey } from '../../../../app/utils/search-key'

describe('searchKey', () => {
  it('finds a name typed with a combining accent', () => {
    expect(searchKey('S\u00e3o Paulo')).toContain(searchKey('Sa\u0303o'))
  })
})

describe('a body weight on an analytics chart', () => {
  it('is shown in the weight unit of the athlete', () => {
    const shown = localizeChartValue(70, 'kg', 'Kilometers', 'Pounds')
    expect(shown.unit).toBe('lbs')
    expect(shown.value).toBeCloseTo(154.32, 1)
    expect(localizeChartValue(70, 'kg', 'Miles', 'Kilograms')).toEqual({ value: 70, unit: 'kg' })
  })
})
