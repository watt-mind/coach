import { expect, it, vi } from 'vitest'

import { attachStreamToWorkout } from '../../../../../../server/utils/repositories/workoutStreamRepository'
import { getAccessibleWorkout } from '../../../../../../server/utils/analyticsScope'
import handler from '../../../../../../server/api/analytics/workout-explorer/density.post'

/** A shorter one can pass by chance: how many arguments a call takes depends on the stack. */
const WEEK_SEC = 7 * 86_400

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

it.each([
  ['Ride', 6],
  ['Run', 0]
])('the torque heatmap of a %s counts %i samples', async (type, expected) => {
  vi.mocked(getAccessibleWorkout).mockResolvedValueOnce({ id: 'w-1', type } as any)
  const { matrix } = await (handler as any)({
    body: {
      analysis: { type: 'single_workout', mode: 'density', workoutId: 'w-1', yField: 'torque' }
    }
  })
  expect(matrix.reduce((sum: number, cell: any) => sum + cell.value, 0)).toBe(expected)
})

const density = async (streams: object, range?: object) => {
  vi.mocked(attachStreamToWorkout).mockResolvedValueOnce({
    id: 'w-1',
    type: 'Ride',
    streams
  } as any)
  return await (handler as any)({
    body: { analysis: { type: 'single_workout', mode: 'density', workoutId: 'w-1', range } }
  })
}

it('uses only paired readings for the cells and both axis bounds when a sensor stops', async () => {
  const { matrix, meta } = await density({
    time: [0, 1, 2, 3, 4],
    cadence: [0, 80, 90, 100, 110],
    watts: [500, 150, 200]
  })

  expect(meta).toMatchObject({ xMin: 80, xMax: 90, yMin: 150, yMax: 200 })
  expect(matrix).toHaveLength(2)
  expect(matrix.map((cell: any) => cell.yIndex)).toEqual([0, 39])
})

it('returns an empty chart when the sensors never overlap', async () => {
  const { matrix, xLabels, yLabels } = await density({
    time: [0, 1, 2, 3],
    cadence: [0, 0, 90, 95],
    watts: [150, 175]
  })
  expect({ matrix, xLabels, yLabels }).toEqual({ matrix: [], xLabels: [], yLabels: [] })
})

it.each([
  ['elapsed_time', 15, 25, 1],
  ['percent_complete', 75, 100, 0],
  ['distance', 100, 200, 0]
])(
  'respects %s selections when cadence ends early or the axis is absent',
  async (alignment, start, end, expected) => {
    const { matrix } = await density(
      { time: [0, 10, 20, 30, 40], cadence: [80, 85, 90], watts: [150, 175, 200, 225, 250] },
      { start, end, alignment }
    )
    expect(matrix.reduce((sum: number, cell: any) => sum + cell.value, 0)).toBe(expected)
  }
)

it('reads a recording of a week', async () => {
  const time = Array.from({ length: WEEK_SEC }, (_, i) => i)
  const streams = {
    time,
    cadence: time.map((i) => 80 + (i % 20)),
    watts: time.map((i) => 150 + (i % 100))
  }
  const { matrix } = await density(streams, {
    start: 0,
    end: WEEK_SEC,
    alignment: 'elapsed_time'
  })
  expect(matrix.reduce((sum: number, cell: any) => sum + cell.value, 0)).toBe(WEEK_SEC)
})

it('tells the cells of a narrow range apart by their index', async () => {
  const { matrix, xLabels } = await density({
    time: [0, 1, 2, 3],
    cadence: [90, 91, 90, 91],
    watts: [200, 201, 200, 201]
  })
  expect(new Set(xLabels).size).toBe(2)
  expect(matrix.map(({ xIndex, yIndex, value }: any) => [xIndex, yIndex, value])).toEqual([
    [0, 0, 2],
    [39, 39, 2]
  ])
})
