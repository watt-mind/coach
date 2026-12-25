import { describe, expect, it } from 'vitest'
import { NOT_COMPLETED } from '../../../../../server/utils/plan-logic'
import { buildWorkoutCleanupQuery } from '../../../../../server/utils/plans/cleanup'

describe('buildWorkoutCleanupQuery', () => {
  const userId = 'user-123'
  const startDate = new Date('2024-01-01T00:00:00Z')
  const endDate = new Date('2024-01-07T23:59:59Z')

  it('selects open workouts by their day only, wherever they are linked', () => {
    expect(buildWorkoutCleanupQuery({ userId, startDate, endDate })).toEqual({
      userId,
      date: { gte: startDate, lte: endDate },
      ...NOT_COMPLETED,
      completionStatus: { notIn: ['COMPLETED', 'SKIPPED'] },
      id: { notIn: [] }
    })
  })

  it('should exclude anchorWorkoutIds', () => {
    const anchorWorkoutIds = ['workout-1', 'workout-2']

    const query = buildWorkoutCleanupQuery({ userId, startDate, endDate, anchorWorkoutIds })

    expect(query.id).toEqual({ notIn: anchorWorkoutIds })
  })
})
