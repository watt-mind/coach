import { beforeEach, expect, it, vi } from 'vitest'
import elevation from '../../../cli/backfill/elevation-gain'
import personalBests from '../../../cli/backfill/pb'
import fitExtras from '../../../cli/backfill/fit-extras-meta'

const db = vi.hoisted(() => ({
  query: vi.fn(),
  update: vi.fn(),
  workouts: vi.fn(),
  fitFiles: vi.fn(),
  attach: vi.fn(),
  upsert: vi.fn(),
  detect: vi.fn(),
  candidates: vi.fn(() => [])
}))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    workout = { update: db.update, findMany: db.workouts, count: async () => 1 }
    fitFile = { findMany: db.fitFiles }
    $queryRaw = db.query
    $disconnect = vi.fn()
  }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      end = vi.fn()
    }
  }
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: db.attach,
  workoutStreamRepository: { upsert: db.upsert }
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectPBs: db.detect, collectCandidates: db.candidates }
}))
vi.mock('../../../server/utils/fit', () => ({
  parseFitFile: vi.fn(),
  extractFitExtrasMeta: () => ({ version: 1 })
}))
beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'mock')
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
it('prefers usable V2 climbs, falls back to legacy and never clears missing data', async () => {
  db.query.mockResolvedValue([
    { id: 'both', elevationGain: 9, altitudeV2: [0, 5], altitude: [0, 7] },
    { id: 'legacy', elevationGain: 9, altitudeV2: [], altitude: [5, 4] },
    { id: 'missing', elevationGain: 9, altitudeV2: null, altitude: null },
    { id: 'invalid', elevationGain: 9, altitudeV2: [1], altitude: [] }
  ])
  await elevation.parseAsync([], { from: 'user' })
  expect(db.update.mock.calls).toEqual([
    [{ where: { id: 'both' }, data: { elevationGain: 5 } }],
    [{ where: { id: 'legacy' }, data: { elevationGain: 0 } }]
  ])
})
it('includes V2 workouts and only saves PBs on apply', async () => {
  db.workouts.mockResolvedValue([{ id: 'w' }])
  const workout = { id: 'w', streams: { time: [1] } }
  db.attach.mockResolvedValue([workout])
  await personalBests.parseAsync([], { from: 'user' })
  expect(db.workouts.mock.calls[0]![0].where.OR).toContainEqual({ streamsV2: { isNot: null } })
  expect(db.candidates).toHaveBeenCalledWith(workout)
  expect(db.detect).not.toHaveBeenCalled()
  await personalBests.parseAsync(['--apply'], { from: 'user' })
  expect(db.detect).toHaveBeenCalledWith(workout, expect.anything())
})
it('keeps already populated metadata and upserts only the missing metadata', async () => {
  db.fitFiles.mockResolvedValue(
    ['streamsV2', 'streams', 'missing'].map((key) => ({
      workoutId: key,
      workout: { [key]: { extrasMeta: { version: 2 } } },
      fileData: Buffer.alloc(1)
    }))
  )
  await fitExtras.parseAsync([], { from: 'user' })
  expect(db.upsert.mock.calls).toEqual([['missing', { extrasMeta: { version: 1 } }]])
})
