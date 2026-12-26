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
