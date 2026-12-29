import { describe, expect, it } from 'vitest'
import { createSeriesColors } from '../../../../app/utils/series-colors'

describe('createSeriesColors', () => {
  it('gives thirty names thirty colours and keeps them', () => {
    const colorOf = createSeriesColors()
    const names = Array.from({ length: 30 }, (_, index) => `series ${index}`)
    const colors = names.map(colorOf)

    expect(new Set(colors).size).toBe(30)
    expect(names.map(colorOf)).toEqual(colors)
  })
})
