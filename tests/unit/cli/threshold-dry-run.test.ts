import { beforeEach, expect, it, vi } from 'vitest'
import thresholds from '../../../cli/backfill/thresholds'
import check from '../../../cli/debug/threshold-check'

const db = vi.hoisted(() => {
  const workout = {
    id: 'w',
    userId: 'u',
    user: { ftp: 200 },
    type: 'Ride',
    date: new Date(),
    durationSec: 300,
    streams: { time: [0, 1] }
  }
  return {
    workout: {
      findUnique: async () => workout,
      count: async () => 1,
      findMany: async () => [workout]
    },
    user: { findUnique: vi.fn(async () => workout.user) },
    sportSettings: {
      findMany: vi.fn(async () => []),
      upsert: vi.fn(async () => ({ isDefault: true, ftp: 200 }))
    }
  }
})
vi.mock('../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../cli/database', () => ({
  openCliDatabase: () => ({ prisma: db, close: vi.fn() })
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  workoutStreamRepository: { findByWorkoutId: async () => ({ time: [0, 1] }) },
  attachStreamsToWorkouts: async (rows: unknown[]) => rows
}))
vi.mock('../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../server/utils/workout-insight-email', () => ({
  queueThresholdUpdateEmail: vi.fn()
}))
vi.mock('@trigger.dev/sdk/v3', () => ({ logger: { log: vi.fn(), warn: vi.fn() } }))

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
it.each([
  [thresholds, ['--dry-run']],
  [check, ['w']]
] as const)('leaves a missing default profile absent in previews', async (command, args) => {
  await command.parseAsync([...args], { from: 'user' })
  expect(db.sportSettings.findMany).toHaveBeenCalledOnce()
  expect(db.sportSettings.upsert).not.toHaveBeenCalled()
})
it('still creates the default when detection is live', async () => {
  await check.parseAsync(['w', '--no-dry-run'], { from: 'user' })
  expect(db.sportSettings.upsert).toHaveBeenCalledOnce()
})
