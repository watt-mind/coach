import { beforeEach, expect, it, vi } from 'vitest'
import { calculatePowerLoad } from '../../../../server/utils/power-load'
import { resolveWorkoutExportContext } from '../../../../server/utils/workout-export-settings'
import { validateCanonicalForDestination } from '../../../../shared/workout-support-matrix'
import { findSportProfile } from '../../../../shared/sport-family'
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

vi.mock('../../../../server/utils/repositories/userRepository', () => ({
  userRepository: { getAltitudeForDate: async () => 0, findFtpForDate: async () => 250 }
}))

it.each(['Triathlon', 'Duathlon', 'Multisport', 'Aquabike'])(
  'uses general FTP for %s power load, and gives it no bike-only file',
  async (type) => {
    state.run = { isDefault: true, ftp: 250 }
    const workout = { ...run, type, durationSec: 7200, normalizedPower: null, intensity: null }
    const streams = {
      time: Array.from({ length: 7200 }, (_, i) => i),
      watts: Array(7200).fill(200)
    }
    const load = await calculatePowerLoad('user-1', workout, streams)
    expect(load?.tss).toBe(128)
    expect(resolveWorkoutExportContext({ type, liveUserFtp: 250 }).ftp).toBe(250)
    const structure = { steps: [{ durationSeconds: 600, power: { value: 200, units: 'w' } }] }
    for (const format of ['zwo', 'rouvy', 'mrc', 'erg'] as const) {
      expect(validateCanonicalForDestination(structure, type, format)).toMatchObject([
        { reason: 'ride_only' }
      ])
    }
  }
)

it('recognizes the source of a running FTP inherited by a trail workout', async () => {
  state.run = findSportProfile(
    [
      { types: ['Run'], source: 'intervals', ftp: 230 },
      { types: ['TrailRun'], source: 'manual', lthr: 162 }
    ],
    'TrailRun'
  )
  expect(await findWorkoutFtp('user-1', { ...run, type: 'TrailRun' } as any)).toBe(230)
})
