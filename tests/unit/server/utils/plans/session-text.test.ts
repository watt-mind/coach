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
    ['120 min', 'Run'],
    ['20kmラン', 'ラン'],
    ['Z2ライド 60分', 'Z2ライド'],
    ['90分钟耐力骑行', '耐力骑行'],
    ['90 perces futás', 'futás'],
    ['60-minütiger Lauf', 'Lauf'],
    ['Sortie de 2h en Z2', 'Sortie en Z2'],
    ['Endurance (Z2, 90 min)', 'Endurance'],
    ['Endurance Ride - 90 min - Z2', 'Endurance Ride - Z2'],
    ['Tempo Run 4:30/km 60 min', 'Tempo Run 4:30/km'],
    ['Week 3 Long Ride 3h', 'Week 3 Long Ride']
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

  it('leaves no half sentence behind an abbreviation', () => {
    expect(withoutAmounts('Fahre ca. 2 Stunden locker. Bleib ruhig.')).toBe('Bleib ruhig.')
    expect(withoutAmounts('Ride 20 min. easy, then stop. Relax.')).toBe('Relax.')
  })

  it('keeps sentences that only say how hard the session is', () => {
    const text = 'Keep RPE 3-4/10. Hold 4:30/km. Tartsd a 2. zónában.'
    expect(withoutAmounts(text)).toBe(text)
    expect(withoutAmounts('保持在Z2区间。骑行90分钟。')).toBe('保持在Z2区间。')
  })
})
