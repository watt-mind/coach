import { beforeAll, expect, it, vi } from 'vitest'

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'athlete' } })
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findExtrasMetaByWorkoutIds: async () => new Map() }
}))

let metricKey: string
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
    workout: { findFirst: async () => workout, findMany: async () => [{ ...workout, id: 'w-0' }] }
  })
})

it.each([
  ['Avg Cadence', 83],
  ['Average Cadence', 83],
  ['Variability Index (VI)', 1.1],
  ['Efficiency Factor (EF)', 1.4],
  ['Aerobic Decoupling', 3.5],
  ['Intensity (IF)', 0.8],
  ['TSS', 60],
  ['TSS (Load)', 60],
  ['Training Load', 48],
  ['Duration', 3000],
  ['Distance', 10000],
  ['Elevation', 120],
  ['Average Pace', 250],
  ['Avg Temp', 22],
  ['Calories', 700],
  ['Work (kJ)', 650]
])('reads the history of %s, as the workout page names it', async (key, value) => {
  metricKey = key
  const { default: handler } =
    await import('../../../../../server/api/workouts/[id]/metric-history.get')
  const { points } = await (handler as any)({})
  expect(points).toMatchObject([{ workoutId: 'w-0', value }])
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
