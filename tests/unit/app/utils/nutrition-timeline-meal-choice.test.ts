import { describe, expect, it } from 'vitest'
import { mapNutritionToTimeline, mealTypeForWindow } from '../../../../app/utils/nutrition-timeline'

const window = (type: string, from: string, to: string, slotName?: string) => ({
  type,
  slotName,
  startTime: `2026-03-02T${from}:00Z`,
  endTime: `2026-03-02T${to}:00Z`,
  targetCarbs: 50,
  targetProtein: 0,
  targetFat: 0
})

const slotsOfItem = (
  record: Record<string, unknown>,
  names: [string, string] = ['Lunch', 'Dinner']
) =>
  mapNutritionToTimeline(
    {
      date: '2026-03-02',
      fuelingPlan: {
        windows: [
          window('DAILY_BASE', '12:00', '13:00', names[0]),
          window('PRE_WORKOUT', '15:00', '16:00'),
          window('DAILY_BASE', '19:00', '21:00', names[1])
        ]
      },
      ...record
    },
    [],
    {
      preWorkoutWindow: 90,
      postWorkoutWindow: 60,
      baseProteinPerKg: 1.6,
      baseFatPerKg: 1,
      weight: 70,
      timezone: 'UTC'
    }
  )
    .filter((w) => w.items.length > 0)
    .map((w) => (w as any).slotName || w.type)

const item = (time: string) => ({ id: 'a', name: 'Rice', logged_at: `2026-03-02T${time}:00Z` })

describe('the meal the athlete chose', () => {
  it('wins over the clock time of the entry', () => {
    expect(slotsOfItem({ lunch: [item('20:00')] })).toEqual(['Lunch'])
    expect(slotsOfItem({ dinner: [item('12:30')] })).toEqual(['Dinner'])
  })

  it('is found in slots with the names of another language of the app', () => {
    const german: [string, string] = ['Mittagessen', 'Abendessen']
    expect(slotsOfItem({ lunch: [item('20:00')] }, german)).toEqual(['Mittagessen'])
    expect(mealTypeForWindow({ type: 'DAILY_BASE', meals: ['Mittagessen'] })).toBe('lunch')
    expect(mealTypeForWindow({ type: 'DAILY_BASE', meals: ['Petit-déjeuner'] })).toBe('breakfast')
  })

  it('leaves food in the slot of its time when the names tell no meal', () => {
    expect(slotsOfItem({ lunch: [item('19:30')] }, ['Meal 1', 'Meal 2'])).toEqual(['Meal 2'])
  })

  it('leaves food added around a session with the session', () => {
    expect(slotsOfItem({ breakfast: [item('15:30')] })).toEqual(['PRE_WORKOUT'])
  })

  it('takes food of a session along when its meal was chosen, as the server does (CW-1460)', () => {
    const chosen = { ...item('15:30'), mealChosen: true }
    expect(slotsOfItem({ lunch: [item('15:30')] })).toEqual(['PRE_WORKOUT'])
    expect(slotsOfItem({ lunch: [chosen] })).toEqual(['Lunch'])
    expect(slotsOfItem({ breakfast: [chosen] })).toEqual(['PRE_WORKOUT'])
  })

  it('leaves a late snack where its time is, as the server does (CW-1423)', () => {
    expect(slotsOfItem({ snacks: [item('19:30')] }, ['Snack', 'Dinner'])).toEqual(['Dinner'])
  })
})
