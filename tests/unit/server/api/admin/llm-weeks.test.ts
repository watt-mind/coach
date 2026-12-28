import { it, expect } from 'vitest'
import { adminWeekStarts } from '../../../../../server/utils/date'
it.each(['2026-04-06', '2026-04-11', '2026-04-12'])('uses consecutive UTC Mondays on %s', (day) => {
  expect(adminWeekStarts(new Date(day))).toEqual({
    thisWeekStart: new Date('2026-04-06'),
    lastWeekStart: new Date('2026-03-30')
  })
})
