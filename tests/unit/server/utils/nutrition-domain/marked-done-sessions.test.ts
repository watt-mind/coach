import { describe, expect, it } from 'vitest'
import {
  selectClosedDayWorkouts,
  selectRelevantWorkouts
} from '../../../../../server/utils/nutrition-domain/workout-selection'

const done = {
  id: 'p1',
  type: 'Ride',
  durationSec: 18000,
  completed: true,
  completionStatus: 'COMPLETED',
  completedWorkouts: []
}
const ride = (over = {}) => ({ id: 'w1', type: 'VirtualRide', durationSec: 17000, ...over })
const ids = (rows: any[]) => rows.map((row) => row.id)

describe('planned sessions marked done', () => {
  it('counts one without an activity, on an open and on a closed day', () => {
    expect(ids(selectRelevantWorkouts([], [done]))).toEqual(['p1'])
    expect(ids(selectClosedDayWorkouts([], [done]))).toEqual(['p1'])
  })

  it('does not count a linked one twice', () => {
    expect(ids(selectRelevantWorkouts([ride({ plannedWorkoutId: 'p1' })], [done]))).toEqual(['w1'])
    const linkedElsewhere = { ...done, completedWorkouts: [{ id: 'w9' }] }
    expect(selectClosedDayWorkouts([], [linkedElsewhere])).toEqual([])
  })

  it('takes a matching activity imported afterwards for the same session', () => {
    expect(ids(selectRelevantWorkouts([ride()], [done]))).toEqual(['w1'])
  })

  it('keeps the session next to another sport or a much shorter ride', () => {
    expect(ids(selectClosedDayWorkouts([ride({ type: 'Run' })], [done]))).toEqual(['w1', 'p1'])
    expect(ids(selectClosedDayWorkouts([ride({ durationSec: 1200 })], [done]))).toEqual([
      'w1',
      'p1'
    ])
  })

  it('gives each of two activities to the session of its length, whatever the order', () => {
    const short = { ...done, id: 'short', durationSec: 3600 }
    const activities = [ride(), ride({ id: 'w2', durationSec: 3500 })]
    expect(ids(selectClosedDayWorkouts(activities, [short, done]))).toEqual(['w1', 'w2'])
  })

  it('knows a strength session by the other name of its recording', () => {
    const gym = { ...done, type: 'Gym', durationSec: 3600 }
    const recorded = ride({ type: 'WeightTraining', durationSec: 3500 })
    expect(ids(selectRelevantWorkouts([recorded], [gym]))).toEqual(['w1'])
  })

  it('leaves missed and skipped sessions out of a closed day', () => {
    const open = { ...done, completed: false, completionStatus: 'PENDING' }
    const skipped = { ...done, completed: false, completionStatus: 'SKIPPED' }
    expect(selectClosedDayWorkouts([], [open, skipped])).toEqual([])
    expect(ids(selectRelevantWorkouts([], [open, skipped]))).toEqual(['p1'])
  })
})
