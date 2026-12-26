import { it, expect } from 'vitest'
import { publicPlanDay } from '../../app/components/plans/publicPlanDay'
it('uses the UTC weekday even with a conflicting index and falls back only for undated sessions', () => {
  expect(publicPlanDay({ date: '2026-03-15T00:00:00Z', dayIndex: 0 })).toBe(6)
  expect(publicPlanDay({ date: '2026-03-16', dayIndex: 6 })).toBe(0)
  expect(publicPlanDay({ dayIndex: 3 })).toBe(3)
  expect(publicPlanDay({ date: 'invalid', dayIndex: 3 })).toBeUndefined()
})
