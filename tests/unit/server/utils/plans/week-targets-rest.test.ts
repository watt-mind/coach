import { describe, expect, it } from 'vitest'
import { recalculateUpcomingWeeks } from '../../../../../server/utils/plans/week-targets'
import { isRestWeek } from '../../../../../shared/rest-week'

describe('a week set to 0 hours (CW-1381)', () => {
  it('is told apart from a 0 stored for a missing volume', () => {
    expect(isRestWeek({ volumeTargetMinutes: 0, tssTarget: 0 })).toBe(true)
    expect(isRestWeek({ volumeTargetMinutes: 0, tssTarget: 180 })).toBe(false)
    expect(isRestWeek({ volumeTargetMinutes: null, tssTarget: 0 })).toBe(false)
  })

  it('stays off when the volume or rhythm of the plan changes', () => {
    const week = (weekNumber: number, volumeTargetMinutes: number) => ({
      id: `week-${weekNumber}`,
      weekNumber,
      startDate: new Date(Date.UTC(2027, 0, 4 + (weekNumber - 1) * 7)),
      endDate: new Date(Date.UTC(2027, 0, 10 + (weekNumber - 1) * 7)),
      isRecovery: false,
      volumeTargetMinutes,
      tssTarget: volumeTargetMinutes ? 200 : 0
    })
    const blocks = [{ type: 'BASE', order: 1, durationWeeks: 2, weeks: [week(1, 300), week(2, 0)] }]
    const today = new Date('2027-01-01T00:00:00Z')

    expect(recalculateUpcomingWeeks({ blocks, today, baseVolumeMinutes: 600 })).toMatchObject([
      { id: 'week-1', volumeTargetMinutes: 600 }
    ])
    expect(recalculateUpcomingWeeks({ blocks, today, recoveryRhythm: 2 })).toEqual([
      { id: 'week-2', isRecovery: true, volumeTargetMinutes: 0, tssTarget: 0 }
    ])
  })
})
