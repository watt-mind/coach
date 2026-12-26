import { beforeEach, expect, it, vi } from 'vitest'
import { findWorkoutFtp } from '../../../../server/utils/workout-ftp'
import { prisma } from '../../../../server/utils/db'

const { state } = vi.hoisted(() => ({ state: { run: {} as any, general: { ftp: 250 } } }))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ ftp: 250 })) },
    metricHistory: { findMany: vi.fn() },
    workout: { findMany: vi.fn(async () => []) }
  }
}))
vi.mock('../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {
    getForActivityType: async () => state.run,
    getDefault: async () => state.general
  }
}))

const run = { type: 'Run', source: 'garmin', ftp: null, date: new Date('2026-06-10T08:00:00Z') }
const change = (oldValue: number | null) =>
  vi
    .mocked(prisma.metricHistory.findMany)
    .mockResolvedValue([{ value: 250, oldValue, date: new Date('2026-01-01') }] as any)
const profile = (ftp: number) => {
  state.run = { types: ['Run'], ftp, createdAt: new Date('2026-02-01') }
}

beforeEach(() => vi.clearAllMocks())

it('reads nothing more for a profile that still has the general FTP', async () => {
  profile(250)
  expect(await findWorkoutFtp('user-1', run as any)).toBeNull()
  expect(prisma.metricHistory.findMany).not.toHaveBeenCalled()
  expect(prisma.workout.findMany).not.toHaveBeenCalled()
})

it('goes through the workouts only when the history leaves it open', async () => {
  profile(220)
  change(220)
  expect(await findWorkoutFtp('user-1', run as any)).toBeNull()
  expect(prisma.workout.findMany).not.toHaveBeenCalled()

  change(null)
  expect(await findWorkoutFtp('user-1', run as any)).toBe(220)
})
