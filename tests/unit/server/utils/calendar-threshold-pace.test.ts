import { expect, it, vi } from 'vitest'
import { getCalendarDataForUser } from '../../../../server/utils/calendar-data'

const athlete = vi.hoisted(() => ({ distanceUnits: 'Miles' }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: async () => athlete },
    dailyMetric: { findMany: async () => [] },
    plannedWorkout: { findMany: async () => [] },
    metricHistory: {
      findMany: async () => [
        { date: new Date('2026-03-08'), type: 'THRESHOLD_PACE', oldValue: 300, value: 299.6 }
      ]
    }
  }
}))
vi.mock('../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: async () => [] }
}))
vi.mock('../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getForUser: async () => [] }
}))
vi.mock('../../../../server/utils/repositories/calendarNoteRepository', () => ({
  calendarNoteRepository: { getForUser: async () => [] }
}))
vi.mock('../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findManyByWorkoutIds: async () => new Set() }
}))
vi.mock('../../../../server/utils/cleared-legacy-metrics', () => ({
  withoutClearedMetrics: async () => []
}))
vi.mock('../../../../server/utils/services/bodyMeasurementService', () => ({
  applyMeasurementCorrections: async () => []
}))

it.each([
  ['Miles', '8:03/mi → 8:02/mi'],
  ['Kilometers', '5:00/km → 5:00/km']
])('formats both threshold paces in %s without changing stored seconds', async (units, label) => {
  athlete.distanceUnits = units
  const day = new Date('2026-03-08')
  const { activities } = await getCalendarDataForUser('athlete', day, day, {
    includeNutrition: false,
    includeGoals: false,
    includePersonalBests: false
  })
  expect(activities[0]).toMatchObject({
    title: 'Threshold Pace: ' + label,
    value: 299.6,
    oldValue: 300
  })
})
