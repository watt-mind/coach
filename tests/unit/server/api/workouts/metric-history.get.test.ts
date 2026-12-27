import { athleteWeek } from '../../../fixtures/athlete-week'
import { beforeAll, expect, it, vi } from 'vitest'

const extrasMeta = vi.hoisted(() => new Map<string, any>())
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'athlete' } })
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findExtrasMetaByWorkoutIds: async () => extrasMeta }
}))

let metricKey: string
const findMany = vi.fn()
const workout = {
  id: 'w-1',
  userId: 'athlete',
  type: 'Run',
  date: new Date('2026-03-10T00:00:00Z'),
  averageCadence: 83,
  variabilityIndex: 1.1,
  efficiencyFactor: 1.4,
  decoupling: 3.5,
  intensity: 0.8,
  tss: 60,
  ctl: 50,
  atl: 62,
  trainingLoad: 48,
  durationSec: 3000,
  distanceMeters: 10000,
  elevationGain: 120,
  averageSpeed: 4,
  avgTemp: 22,
  calories: 700,
  kilojoules: 650
}

beforeAll(() => {
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('getQuery', () => ({ metricKey }))
  vi.stubGlobal('getRouterParam', () => 'w-1')
  vi.stubGlobal('prisma', {
    workout: { findFirst: async () => workout, findMany }
  })
})

it('says how the cadence of each value was counted', async () => {
  metricKey = 'Avg Cadence'
  findMany.mockResolvedValue([{ ...workout, id: 'w-0', source: 'garmin', averageCadence: 110 }])
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points, periodPoints } = await (handler as any)({})
  expect(points[0]).toMatchObject({ cadenceScale: 1, value: 110 })
  expect(periodPoints[0]).toMatchObject({ cadenceScale: 1, value: 110 })
})

it.each([
  ['Avg Cadence', 83],
  ['Average Cadence', 83],
  ['Variability Index (VI)', 1.1],
  ['Efficiency Factor (EF)', 1.4],
  ['Aerobic Decoupling', 3.5],
  ['Intensity (IF)', 0.8],
  ['TSS', 60],
  ['Form (TSB)', -12],
  ['TSS (Load)', 60],
  ['Training Load', 48],
  ['Duration', 3000],
  ['Distance', 10000],
  ['Elevation', 120],
  ['Average Pace', 300],
  ['Average Speed', 10000 / 3000],
  ['Avg Temp', 22],
  ['Calories', 700],
  ['Work (kJ)', 650]
])('reads the history of %s, as the workout page names it', async (key, value) => {
  metricKey = key
  findMany.mockResolvedValue([{ ...workout, id: 'w-0' }])
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points } = await (handler as any)({})
  expect(points).toMatchObject([{ workoutId: 'w-0', value }])
})

it('returns every activity of the period for the averages, also those that are not listed', async () => {
  metricKey = 'Avg Cadence'
  const rides = Array.from({ length: 60 }, (_, i) => ({
    ...workout,
    id: `w-${i}`,
    date: new Date(workout.date.getTime() - (i + 1) * 12 * 3_600_000)
  }))
  findMany.mockImplementation(async ({ where, take }: any) =>
    rides.filter(({ date }) => date < where.date.lt && !(date < where.date.gte)).slice(0, take)
  )
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points, periodPoints } = await (handler as any)({})

  expect(points).toHaveLength(12)
  expect(periodPoints).toHaveLength(60)
  expect(periodPoints[0]).toEqual({ date: rides[0]!.date, value: 83, cadenceScale: 2 })
})

it.each([
  ['Run', 'garmin', []],
  ['Run', 'intervals', [250]],
  ['Ride', 'garmin', [250]]
])('FTP at Time of a %s from %s', async (type, source, values) => {
  metricKey = 'FTP at Time'
  const stored: Record<string, unknown> = { ...workout, id: 'w-0', type, source, ftp: 250 }
  vi.stubGlobal('prisma', {
    workout: {
      findFirst: async () => ({ ...workout, type }),
      findMany: async ({ select }: any) => [
        Object.fromEntries(Object.keys(select).map((key) => [key, stored[key]]))
      ]
    }
  })
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points } = await (handler as any)({})
  expect(points.map((point: any) => point.value)).toEqual(values)
})

it('leaves a load measured as TRIMP out of the TSS history', async () => {
  metricKey = 'TSS (Load)'
  const trimpOnly = { ...workout, id: 'w-0', tss: null, trainingLoad: null, trimp: 100 }
  vi.stubGlobal('prisma', {
    workout: {
      findFirst: async () => workout,
      findMany: async () => [trimpOnly, { ...workout, id: 'w-2', tss: 50 }]
    }
  })
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points, periodPoints } = await (handler as any)({})
  expect(points.map(({ value }: any) => value)).toEqual([50])
  expect(periodPoints.map(({ value }: any) => value)).toEqual([50])
})

/** Answers with only the selected columns, like the database. */
const historyOf = (row: Record<string, unknown>) =>
  vi.stubGlobal('prisma', {
    workout: {
      findFirst: async () => workout,
      findMany: async ({ select }: any) => [
        Object.fromEntries(Object.keys(select).map((key) => [key, row[key]]))
      ]
    }
  })

it.each([
  ['TSS (Load)', { tss: 0, trainingLoad: null, manuallyEditedFields: ['tss'] }, [0]],
  ['TSS (Load)', { tss: null, trainingLoad: null }, []],
  [
    'Calories',
    { source: 'whoop', calories: null, manuallyEditedFields: ['calories'] },
    [] as number[]
  ]
])('reads %s of %o as the workout page does', async (key, values, expected) => {
  metricKey = key
  historyOf({ ...workout, id: 'w-0', ...values })
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points } = await (handler as any)({})
  expect(points.map((point: any) => point.value)).toEqual(expected)
})

it.each([
  ['Training Stress Score', []],
  ['Total Ascent', [0]]
])('reads a recorded 0 of %s as %o', async (key, expected) => {
  metricKey = key
  historyOf({ ...workout, id: 'w-0' })
  extrasMeta.set('w-0', { sessionSummary: { trainingStressScore: 0, totalAscent: 0 } })
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points } = await (handler as any)({})
  expect(points.map((point: any) => point.value)).toEqual(expected)
})

it('includes an explicit zero in the TSS history and its averages', async () => {
  metricKey = 'TSS'
  vi.stubGlobal('prisma', {
    workout: {
      findFirst: async () => ({ ...workout, type: 'Ride' }),
      findMany: async () => [
        athleteWeek.ride,
        {
          ...athleteWeek.ride,
          id: 'provider',
          manuallyEditedFields: [],
          tss: 0,
          trainingLoad: null,
          hrLoad: 48
        },
        {
          ...athleteWeek.ride,
          id: 'missing',
          manuallyEditedFields: [],
          tss: 0,
          trainingLoad: null,
          trimp: null
        },
        { ...athleteWeek.ride, id: 'unknown', tss: null, trainingLoad: null, trimp: null }
      ]
    }
  })
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points, periodPoints } = await (handler as any)({})
  expect(points.map(({ value }: any) => value)).toEqual([0, 48])
  expect(periodPoints.map(({ value }: any) => value)).toEqual([0, 48])
})
