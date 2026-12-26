import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Command } from 'commander'
import feel from '../../../cli/backfill/feel'
import parsing from '../../../cli/backfill/intervals-parsing'
import plans from '../../../cli/backfill/planned-workouts'
import scores from '../../../cli/backfill/wellness-scores'
import power from '../../../cli/backfill/max-watts'
import pbs from '../../../cli/backfill/pb'
import thresholds from '../../../cli/backfill/thresholds'
import oura from '../../../cli/backfill/wellness-oura'
import clean from '../../../cli/db/clean-fit'
import rotate from '../../../cli/oauth/rotate-secret'
import costs from '../../../cli/llm/recalculate-costs'
import pbCheck from '../../../cli/debug/pb-check'
import thresholdCheck from '../../../cli/debug/threshold-check'

const db = vi.hoisted(() => ({
  read: vi.fn(),
  fail: vi.fn(),
  disconnect: vi.fn(),
  end: vi.fn()
}))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    workout = { findMany: db.read, count: db.read, findUnique: db.read }
    plannedWorkout = { findMany: db.read, update: db.fail }
    wellness = { count: db.read }
    fitFile = { findMany: db.read }
    integration = { findMany: db.read }
    oAuthApp = { findUnique: db.read }
    llmUsage = { findMany: db.read }
    $executeRaw = db.read
    $disconnect = db.disconnect
  }
}))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      end = db.end
    }
  }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('../../../server/utils/repositories/oauthRepository', () => ({ oauthRepository: {} }))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: async (rows: unknown[]) => rows
}))
vi.mock('../../../server/utils/services/thresholdDetectionService', () => ({
  thresholdDetectionService: { detectThresholdIncreases: db.fail }
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectPBs: db.fail }
}))
vi.mock('../../../server/utils/services/ouraService', () => ({ OuraService: { syncDay: db.fail } }))

const previous = process.exitCode
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('DATABASE_URL', 'mock')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  db.read.mockRejectedValue(new Error('read failed'))
  db.fail.mockRejectedValue(new Error('row failed'))
  process.exitCode = 0
})
afterEach(() => {
  process.exitCode = previous
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
const commands: [Command, string[]][] = [
  [feel, []],
  [parsing, []],
  [plans, []],
  [scores, []],
  [power, []],
  [pbs, []],
  [thresholds, []],
  [oura, []],
  [clean, []],
  [rotate, ['--client-id', 'app']],
  [costs, []],
  [pbCheck, ['w']],
  [thresholdCheck, ['w']]
]
for (const [command, args] of commands) {
  it(`${command.name()} signals a failed query after cleanup`, async () => {
    await command.parseAsync(args, { from: 'user' })
    expect(db.read).toHaveBeenCalledOnce()
    expect(db.disconnect).toHaveBeenCalledOnce()
    expect(db.end).toHaveBeenCalledOnce()
    expect(process.exitCode).toBe(1)
  })
}
for (const command of [parsing, pbs, thresholds, oura]) {
  it(`${command.name()} returns failure even when a row error is caught locally`, async () => {
    const row = {
      id: 'w',
      userId: 'u',
      externalId: '42',
      streams: { time: [1] },
      rawJson: { id: 42, start_date_local: '2026-03-08T10:00:00', duration: 1800 }
    }
    if (command === pbs || command === thresholds) db.read.mockResolvedValueOnce(1)
    db.read.mockResolvedValueOnce([row])
    const args = command === oura ? ['--hard', '--days', '1'] : command === pbs ? ['--apply'] : []
    await command.parseAsync(args, { from: 'user' })
    expect(db.fail).toHaveBeenCalledOnce()
    expect(process.exitCode).toBe(1)
  })
}

it('reports unsupported hard previews without contacting Oura', async () => {
  await oura.parseAsync(['--hard', '--dry-run'], { from: 'user' })
  expect(db.read).not.toHaveBeenCalled()
  expect(db.fail).not.toHaveBeenCalled()
  expect(process.exitCode).toBe(1)
})
