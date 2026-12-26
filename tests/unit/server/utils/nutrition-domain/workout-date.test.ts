import { describe, expect, it } from 'vitest'
import { getWorkoutDate } from '../../../../../server/utils/nutrition-domain/workout'
import { selectRelevantWorkouts } from '../../../../../server/utils/nutrition-domain/workout-selection'
import { getWorkoutDate as getTimelineWorkoutDate } from '../../../../../app/utils/nutrition-timeline'

const at = '2026-07-21T17:30:00.000Z'

describe.each([
  ['server', getWorkoutDate],
  ['timeline', getTimelineWorkoutDate]
])('getWorkoutDate (%s)', (_name, resolve) => {
  it.each(['strava', 'garmin', 'wahoo'])('trusts the timestamp of a %s workout row', (source) => {
    expect(resolve({ source, date: at }, 'UTC')).toBe(Date.parse(at))
  })

  it('keeps the planned start time of a planned row, also after a spread', () => {
    const planned = { date: new Date('2026-07-21T00:00:00Z'), completed: false, startTime: '07:00' }

    for (const row of [planned, { ...planned, source: 'planned' }]) {
      expect(resolve(row, 'UTC')).toBe(Date.parse('2026-07-21T07:00:00.000Z'))
    }
  })

  it('keeps a workout recorded at midnight at midnight', () => {
    expect(resolve({ source: 'strava', date: '2026-07-21T00:00:00Z' }, 'UTC')).toBe(
      Date.parse('2026-07-21T00:00:00.000Z')
    )
  })

  it('does not take the day of an old hand-made entry for midnight', () => {
    const date = '2026-07-21T00:00:00Z'
    const old = { source: 'manual', externalId: 'manual-1784592000000', date }

    expect(resolve(old, 'UTC')).toBe(Date.parse('2026-07-21T10:00:00.000Z'))
    expect(resolve(old, 'Europe/Budapest')).toBe(Date.parse(date))
    const entered = { ...old, externalId: 'manual-0b0f7c5e-3f0a-4c59-9a55-0b7f1d6a2c11' }
    expect(resolve(entered, 'UTC')).toBe(Date.parse(date))
  })

  it('does not read a planned date without a time as midnight', () => {
    expect(resolve({ completed: false, date: '2026-07-21T00:00:00Z' }, 'UTC')).toBe(
      Date.parse('2026-07-21T10:00:00.000Z')
    )
  })

  it('reads midnight UTC on a completed row as the evening it was in Los Angeles', () => {
    const row = { source: 'strava', date: '2026-07-22T00:00:00Z' }

    // 17:00 on the 21st, not 10:00 on the 22nd
    expect(resolve(row, 'America/Los_Angeles')).toBe(Date.parse('2026-07-22T00:00:00.000Z'))
    expect(resolve({ ...row, completed: false }, 'America/Los_Angeles')).toBe(
      Date.parse('2026-07-22T17:00:00.000Z')
    )
  })
})

describe('selectRelevantWorkouts', () => {
  it('leaves skipped sessions out', () => {
    const planned = [
      { id: 'skipped', completionStatus: 'SKIPPED' },
      { id: 'open', completionStatus: 'PENDING' },
      { id: 'no-status' }
    ]

    expect(selectRelevantWorkouts([], planned).map((w) => w.id)).toEqual(['open', 'no-status'])
  })
})
