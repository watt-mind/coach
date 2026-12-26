import { describe, expect, it, vi } from 'vitest'

import { countPlannedSessions } from '../../../../server/utils/calendar-data'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

const planned = (status: string, extra = {}) => ({ source: 'planned', status, tss: 40, ...extra })
const ride = { source: 'completed', status: 'completed', linkedPlannedWorkout: null }

describe('countPlannedSessions', () => {
  it.each([
    ['a session marked done without an activity', [planned('completed_plan')], 1, 1],
    ['a missed session next to an unplanned ride', [planned('missed'), ride], 1, 0],
    [
      'a session with its activity, and one still to come',
      [{ ...ride, linkedPlannedWorkout: { id: 'p', type: 'Run', tss: 40 } }, planned('planned')],
      2,
      1
    ],
    [
      'notes, rest days and skipped sessions',
      [planned('note'), planned('skipped'), planned('completed_plan', { type: 'Rest' }), ride],
      0,
      0
    ]
  ])('%s', (_name, activities, plannedCount, completedCount) => {
    expect(countPlannedSessions(activities)).toEqual({
      plannedCount,
      completedCount,
      plannedTss: plannedCount * 40
    })
  })
})

it('counts the plan only on its scheduled day when completed tomorrow', () => {
  const linked = {
    ...ride,
    date: '2026-12-21T10:00:00Z',
    dateKey: '2026-12-21',
    linkedPlannedWorkout: { id: 'p', date: '2026-12-20T00:00:00Z', type: 'Ride', tss: 60 }
  }
  expect(countPlannedSessions([linked])).toEqual({
    plannedCount: 0,
    completedCount: 0,
    plannedTss: 0
  })
  expect(countPlannedSessions([planned('completed_plan', { id: 'p', tss: 60 })])).toEqual({
    plannedCount: 1,
    completedCount: 1,
    plannedTss: 60
  })
})
