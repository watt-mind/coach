import { beforeEach, describe, expect, it, vi } from 'vitest'
import comparisonIntervals from '../../../../../server/api/analytics/workout-comparison/intervals.post'
import comparisonStreams from '../../../../../server/api/analytics/workout-comparison/streams.post'
import comparisonWorkouts from '../../../../../server/api/analytics/workout-comparison/workouts.post'
import explorerIntervals from '../../../../../server/api/analytics/workout-explorer/intervals.post'
import explorerStreams from '../../../../../server/api/analytics/workout-explorer/streams.post'
import explorerWorkout from '../../../../../server/api/analytics/workout-explorer/workout.post'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.statusMessage), err))
  return {
    user: { id: 'coach', distanceUnits: 'Kilometers' },
    findMany: vi.fn(),
    single: vi.fn(),
    streams: vi.fn()
  }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => mocks.user)
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { workout: { findMany: mocks.findMany } }
}))
vi.mock('../../../../../server/utils/analyticsScope', () => ({
  assertWorkoutComparisonAccess: vi.fn(async (_userId: string, ids: string[]) => ids),
  resolveAccessibleWorkoutIds: vi.fn(async (_userId: string, ids: string[]) => ids),
  getAccessibleWorkout: mocks.single
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findSeriesByWorkoutIds: mocks.streams },
  attachStreamToWorkout: vi.fn(async (workout: any) => ({
    ...workout,
    streams: { time: [0, 1], watts: [100, 200], lapSplits: [{ avgPower: 200 }] }
  }))
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => null) }
}))

// An athlete without a display name.
const workout = {
  title: 'Ride',
  type: 'Ride',
  date: new Date('2026-07-20T10:00:00Z'),
  user: { name: null, email: 'athlete@example.com' },
  rawJson: {}
}
const comparison = (body: object) => ({ body: { comparison: { type: 'workouts', ...body } } })
const analysis = (body: object) => ({
  body: { analysis: { type: 'single_workout', workoutId: 'a', ...body } }
})
const ids = (count: number) => Array.from({ length: count }, (_, i) => `w-${i}`)

beforeEach(() => {
  vi.clearAllMocks()
  mocks.findMany.mockResolvedValue([
    { id: 'a', ...workout },
    { id: 'b', ...workout }
  ])
  mocks.single.mockResolvedValue({ id: 'a', userId: 'athlete', ...workout })
  const stream = { time: [0, 1], watts: [100, 200], lapSplits: [{ avgPower: 200 }] }
  mocks.streams.mockResolvedValue(
    new Map([
      ['a', stream],
      ['b', stream]
    ])
  )
})

describe('athlete labels without a display name', () => {
  it.each([
    [
      'comparison streams',
      comparisonStreams,
      comparison({ mode: 'stream', workoutIds: ['a', 'b'] })
    ],
    [
      'comparison intervals',
      comparisonIntervals,
      comparison({ mode: 'interval', workoutIds: ['a', 'b'] })
    ],
    ['comparison workouts', comparisonWorkouts, { body: { workoutIds: ['a', 'b'] } }],
    ['explorer workout', explorerWorkout, { body: { workoutId: 'a' } }],
    ['explorer streams', explorerStreams, analysis({ mode: 'stream' })],
    ['explorer intervals', explorerIntervals, analysis({ mode: 'interval' })]
  ])('%s do not use the email address', async (_name, handler, event) => {
    const result = await (handler as any)(event)

    const queries = [
      ...mocks.findMany.mock.calls,
      ...mocks.single.mock.calls.map((c) => c.slice(2))
    ]
    expect(queries.length).toBeGreaterThan(0)
    expect(JSON.stringify(queries)).not.toContain('email')
    // The mocked row carries an email whatever was selected, so read the labels only.
    const labels = JSON.stringify(result, (key, value) => (key === 'user' ? undefined : value))
    expect(labels).toContain('Athlete')
    expect(labels).not.toContain('@')
  })
})

describe('compared streams limits', () => {
  it('accepts 200 workouts and refuses 201 without reading any', async () => {
    await (comparisonStreams as any)(comparison({ mode: 'stream', workoutIds: ids(200) }))
    mocks.streams.mockClear()

    await expect(
      (comparisonStreams as any)(comparison({ mode: 'stream', workoutIds: ids(201) }))
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(mocks.streams).not.toHaveBeenCalled()
  })

  it.each([
    [{ field: 'watts' }, ['time', 'watts', 'extrasMeta']],
    [{ field: 'cadence' }, ['time', 'cadence']],
    [{ field: 'heartrate' }, ['time', 'heartrate']],
    [{ field: 'grade', alignment: 'distance' }, ['time', 'grade', 'distance']]
  ])('reads only the series %o needs', async (options, expected) => {
    await (comparisonStreams as any)(
      comparison({ mode: 'stream', workoutIds: ['a', 'b'], ...options })
    )

    expect(mocks.streams).toHaveBeenCalledWith(['a', 'b'], expected, { numericJson: true })
  })
})

describe('what the comparison reads', () => {
  it.each([
    ['avgPower', ['lapSplits', 'time', 'watts', 'extrasMeta']],
    ['avgHr', ['lapSplits', 'time', 'heartrate']],
    ['duration', ['lapSplits']],
    ['distance', ['lapSplits']]
  ] as const)('reads just the lap inputs for %s', async (field, fields) => {
    await (comparisonIntervals as any)(
      comparison({ mode: 'interval', field, workoutIds: ['a', 'b'] })
    )
    expect(mocks.streams).toHaveBeenCalledWith(['a', 'b'], fields, { numericJson: true })
  })

  it('cuts mile splits from the original distance and clock', async () => {
    mocks.user.distanceUnits = 'Miles'
    try {
      await (comparisonIntervals as any)(
        comparison({ mode: 'interval', field: 'duration', workoutIds: ['a', 'b'] })
      )
      expect(mocks.streams).toHaveBeenCalledWith(['a', 'b'], ['lapSplits', 'time', 'distance'], {
        numericJson: true
      })
    } finally {
      mocks.user.distanceUnits = 'Kilometers'
    }
  })

  it.each(['stream', 'interval'])(
    'reduces %s recordings in batches in selection order',
    async (mode) => {
      const workoutIds = ids(24)
      mocks.findMany.mockResolvedValue(
        workoutIds.map((id) => ({ ...workout, id, title: id })).reverse()
      )
      mocks.streams.mockImplementation(
        async (batch: string[]) =>
          new Map(
            batch.map((id) => [
              id,
              { time: [0, 1], watts: [100, 200], lapSplits: [{ avgPower: 150 }] }
            ])
          )
      )
      const handler = mode === 'stream' ? comparisonStreams : comparisonIntervals
      const result = await (handler as any)(comparison({ mode, workoutIds }))
      expect(mocks.streams.mock.calls.length).toBeGreaterThan(1)
      expect(mocks.streams.mock.calls.flatMap(([batch]) => batch)).toEqual(workoutIds)
      expect(result.datasets.map((row: { label: string }) => row.label.split(' · ')[1])).toEqual(
        workoutIds
      )
    }
  )

  it('selects the recording source for Find Similar', async () => {
    await (comparisonWorkouts as any)({ body: { workoutIds: ['a', 'b'] } })
    expect(mocks.findMany.mock.calls[0]![0].select.source).toBe(true)
  })
})
