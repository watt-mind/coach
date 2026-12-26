import { describe, expect, it } from 'vitest'
import { titleWithoutAmounts, withoutAmounts } from '../../../../../server/utils/plans/session-text'

describe('texts of a shortened session', () => {
  it.each([
    ['20 km easy run', 'easy run'],
    ['Long Run (2h)', 'Long Run'],
    ['3x20 min Sweet Spot', 'Sweet Spot'],
    ['Lauf 1:30 h locker', 'Lauf locker'],
    ['長距離走 20km', '長距離走'],
    ['Z2 Endurance 90min', 'Z2 Endurance'],
    ['Tempo 2 x 15 min @ 90% FTP', 'Tempo @ 90% FTP'],
    ['VO2 Max', 'VO2 Max'],
    ['120 min', 'Run']
  ])('turns the title %s into %s', (title, expected) => {
    expect(titleWithoutAmounts(title, 'Run')).toBe(expected)
  })

  it('drops sentences with amounts and headings without content', () => {
    expect(
      withoutAmounts(
        'Keep 65-75% FTP. Ride 3.5 hours.\nMain set:\n- 3x10 min hard\nCool down well.'
      )
    ).toBe('Keep 65-75% FTP.\nCool down well.')
    expect(withoutAmounts('ゆっくり走る。20kmです。')).toBe('ゆっくり走る。')
  })
})
