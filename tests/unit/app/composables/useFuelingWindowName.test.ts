import { describe, expect, it, vi } from 'vitest'
import { useFuelingWindowName } from '../../../../app/composables/useFuelingWindowName'

vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))

describe('useFuelingWindowName', () => {
  const { windowName } = useFuelingWindowName()

  it('keeps every baseline slot of a day distinct', () => {
    const names = ['Breakfast', 'Lunch', 'Snack', 'Dinner'].map((slotName) =>
      windowName({ type: 'DAILY_BASE', slotName })
    )
    expect(new Set(names).size).toBe(4)
  })

  it('keeps a slot name the athlete wrote', () => {
    expect(windowName({ type: 'DAILY_BASE', slotName: 'Elevenses' })).toBe('Elevenses')
  })

  it('takes the meal from the window key when there is no slot name', () => {
    expect(windowName({ type: 'DAILY_BASE', windowKey: 'DAILY_BASE:lunch' })).toBe('Lunch')
  })

  it('names windows whose type is the stored key of a meal', () => {
    expect(windowName({ type: 'DAILY_BASE:lunch' })).toBe('Lunch')
    expect(windowName({ type: 'PRE_WORKOUT#1' })).toBe(windowName({ type: 'PRE_WORKOUT' }))
  })

  it('keeps the place in training next to the meal', () => {
    const name = windowName({ type: 'PRE_WORKOUT', meals: ['Breakfast'] })
    expect(name).toMatch(/pre/i)
    expect(name).toContain('Breakfast')
  })
})
