import { describe, expect, it } from 'vitest'
import { creditedWindowOfItem } from '../../../../../server/utils/nutrition/logged-window'

const window = (type: string, from: string, to: string, slotName?: string) => ({
  type,
  slotName,
  startTime: `2026-03-02T${from}:00Z`,
  endTime: `2026-03-02T${to}:00Z`
})

describe('creditedWindowOfItem', () => {
  it('knows slots named in another language of the app', () => {
    const lunch = window('DAILY_BASE', '12:00', '13:00', 'Mittagessen')
    const ride = window('PRE_WORKOUT', '15:00', '16:00')
    const rice = {
      name: 'Rice',
      mealType: 'lunch',
      mealChosen: true,
      at: Date.parse('2026-03-02T15:30:00Z')
    }

    expect(creditedWindowOfItem([lunch, ride], rice)).toBe(lunch)
  })
})
