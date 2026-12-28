import { afterEach, expect, it, vi } from 'vitest'
import { daysUntilDay } from '../../../../app/utils/days-until'

afterEach(() => vi.useRealTimers())

it.each([
  ['Asia/Tokyo', '2026-06-09T23:00:00Z', 0],
  ['America/New_York', '2026-06-10T00:30:00Z', 1],
  ['UTC', '2026-06-08T12:00:00Z', 2],
  ['UTC', '2026-06-11T12:00:00Z', -1]
])('counts from the day in %s at %s', (timeZone, now, days) => {
  vi.useFakeTimers({ now: new Date(now) })
  expect(daysUntilDay('2026-06-10T00:00:00.000Z', timeZone)).toBe(days)
})
