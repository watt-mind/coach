import { expect, it, vi } from 'vitest'

import handler from '../../../../../../server/api/analytics/workout-explorer/density.post'

vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
})

vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../../server/utils/analyticsScope', () => ({
  getAccessibleWorkout: vi.fn(async () => ({ id: 'w-1', type: 'Ride' }))
}))
vi.mock('../../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: {
      time: [0, 1, 2, 58, 59, 60],
      cadence: [80, 85, 90, 80, 85, 90],
      watts: [100, 150, 200, 100, 150, 200]
    }
  }))
}))

it.each([
  ['nothing in a recording gap', 40, 60, 0],
  ['the samples of the range', 90, 100, 3]
])('the density heatmap counts %s', async (_name, start, end, expected) => {
  const { matrix } = await (handler as any)({
    body: {
      analysis: {
        type: 'single_workout',
        mode: 'density',
        workoutId: 'w-1',
        range: { start, end, alignment: 'percent_complete' }
      }
    }
  })
  expect(matrix.reduce((sum: number, cell: any) => sum + cell.value, 0)).toBe(expected)
})
