import { describe, expect, it } from 'vitest'
import { mapNutritionToTimeline } from '../../../../app/utils/nutrition-timeline'

const window = (type: string, from: string, to: string, slotName?: string) => ({
  type,
  slotName,
  startTime: `2026-03-02T${from}:00Z`,
  endTime: `2026-03-02T${to}:00Z`,
  targetCarbs: 50,
  targetProtein: 0,
  targetFat: 0
})

const slotsOfItem = (record: Record<string, unknown>) =>
  mapNutritionToTimeline(
    {
      date: '2026-03-02',
      fuelingPlan: {
        windows: [
          window('DAILY_BASE', '12:00', '13:00', 'Lunch'),
          window('PRE_WORKOUT', '15:00', '16:00'),
          window('DAILY_BASE', '19:00', '21:00', 'Dinner')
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

  it('leaves food added around a session with the session', () => {
    expect(slotsOfItem({ breakfast: [item('15:30')] })).toEqual(['PRE_WORKOUT'])
  })
})
