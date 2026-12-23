import { describe, expect, it } from 'vitest'
import { filterGoalsForContext } from '../../../../server/utils/goal-context'

const keeps = (eventDate: string, timezone: string, now: string) =>
  filterGoalsForContext([{ eventDate: new Date(eventDate) }], timezone, new Date(now)).length === 1

describe('filterGoalsForContext', () => {
  it('keeps a goal on its event day when the date is stored as local midnight', () => {
    expect(keeps('2026-10-22T22:00:00Z', 'Europe/Budapest', '2026-10-23T08:00:00Z')).toBe(true)
  })

  it('drops the goal the day after', () => {
    expect(keeps('2026-10-22T22:00:00Z', 'Europe/Budapest', '2026-10-24T08:00:00Z')).toBe(false)
  })

  it('drops an end-of-day date the day after for users west of UTC', () => {
    expect(keeps('2026-10-24T06:59:59Z', 'America/Los_Angeles', '2026-10-24T18:00:00Z')).toBe(false)
  })

  it('keeps a goal stored as UTC midnight through that day', () => {
    expect(keeps('2026-10-23T00:00:00Z', 'America/Los_Angeles', '2026-10-24T05:00:00Z')).toBe(true)
  })

  it('accepts the user day as UTC midnight for the reference date', () => {
    expect(keeps('2026-10-23T06:59:59Z', 'America/Los_Angeles', '2026-10-23T00:00:00Z')).toBe(false)
    expect(keeps('2026-10-24T06:59:59Z', 'America/Los_Angeles', '2026-10-23T00:00:00Z')).toBe(true)
  })
})
