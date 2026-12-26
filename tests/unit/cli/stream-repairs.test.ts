import { beforeEach, expect, it, vi } from 'vitest'
import thresholds from '../../../cli/backfill/thresholds'
import power from '../../../cli/backfill/power-summary-from-streams'
import elevation from '../../../cli/backfill/elevation-gain'
import personalBests from '../../../cli/backfill/pb'
import fitExtras from '../../../cli/backfill/fit-extras-meta'

const db = vi.hoisted(() => ({
  query: vi.fn(),
  powerQuery: vi.fn(),
  thresholds: vi.fn(),
  update: vi.fn(),
  workouts: vi.fn(),
  fitFiles: vi.fn(),
  binary: vi.fn(async () => ({ fileData: Buffer.alloc(1) })),
  attach: vi.fn(),
  upsert: vi.fn(),
  presence: vi.fn(),
  legacy: vi.fn(),
  v2: vi.fn(),
  detect: vi.fn(),
  candidates: vi.fn(() => [])
}))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    workout = { update: db.update, findMany: db.workouts, count: async () => 1 }
    workoutStream = { update: db.legacy }
    workoutStreamV2 = { update: db.v2 }
    fitFile = { findMany: db.fitFiles, findUniqueOrThrow: db.binary }
    $queryRaw = db.query
    $queryRawUnsafe = db.powerQuery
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
  workoutStreamRepository: { upsert: db.upsert, findManyByWorkoutIds: db.presence }
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectPBs: db.detect, collectCandidates: db.candidates }
}))
vi.mock('../../../server/utils/services/thresholdDetectionService', () => ({
  thresholdDetectionService: { detectThresholdIncreases: db.thresholds }
}))
vi.mock('../../../server/utils/fit', () => ({
  parseFitFile: vi.fn(),
  extractFitExtrasMeta: () => ({ version: 1 })
}))
beforeEach(() => {
  vi.clearAllMocks()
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
it('keeps already populated metadata and writes only missing metadata on usable streams', async () => {
  const existing = { id: 'saved', extrasMeta: { version: 2 } }
  const rows = [
    { workoutId: 'streamsV2', workout: { streamsV2: existing } },
    { workoutId: 'streams', workout: { streams: existing } },
    { workoutId: 'missing', workout: { streamsV2: { id: 'v2', extrasMeta: null } } },
    { workoutId: 'old', workout: { streams: { id: 'legacy', extrasMeta: null } } },
    {
      workoutId: 'fallback',
      workout: {
        streamsV2: { id: 'empty', extrasMeta: { version: 2 } },
        streams: { id: 'v1', extrasMeta: null }
      }
    },
    { workoutId: 'absent', workout: {} }
  ]
  db.fitFiles.mockResolvedValue(rows.map((row) => ({ ...row, fileData: Buffer.alloc(1) })))
  db.presence.mockResolvedValue(
    new Map([
      ['streamsV2', { id: existing.id, workoutId: 'streamsV2' }],
      ['streams', { id: existing.id, workoutId: 'streams' }],
      ['missing', { id: 'v2', workoutId: 'missing' }],
      ['old', { id: 'legacy', workoutId: 'old' }],
      ['fallback', { id: 'v1', workoutId: 'fallback' }]
    ])
  )
  await fitExtras.parseAsync([], { from: 'user' })
  expect(db.upsert).not.toHaveBeenCalled()
  const write = (id: string, workoutId: string) => [
    { where: { id, workoutId }, data: { extrasMeta: { version: 1 } }, select: { id: true } }
  ]
  expect(db.v2.mock.calls).toEqual([write('v2', 'missing')])
  expect(db.legacy.mock.calls).toEqual([write('legacy', 'old'), write('v1', 'fallback')])
})

it('keeps threshold analysis on the same client as stream reads', async () => {
  const workout = { id: 'w', streams: { time: [1], watts: [100] } }
  db.workouts.mockResolvedValue([{ id: 'w' }])
  db.attach.mockResolvedValue([workout])
  let selected
  db.thresholds.mockImplementationOnce(() => {
    selected = globalThis.prismaGlobalV2
  })
  await thresholds.parseAsync(['--dry-run'], { from: 'user' })
  expect(selected).toBeDefined()
  expect(db.workouts.mock.calls[0]![0].where.OR).toContainEqual({ streamsV2: { isNot: null } })
  expect(db.thresholds).toHaveBeenCalledWith(workout, {
    dryRun: true,
    noNotify: true,
    prismaOverride: selected
  })
})
it('uses V2 watts across count, preview and repair and preserves manual power edits', async () => {
  db.powerQuery
    .mockResolvedValueOnce([{ count: 1 }])
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([
      {
        id: 'w',
        watts: [60, 80],
        maxWatts: null,
        averageWatts: null,
        normalizedPower: 75,
        manuallyEditedFields: ['maxWatts']
      }
    ])
  await power.parseAsync([], { from: 'user' })
  expect(db.powerQuery).toHaveBeenCalledTimes(3)
  for (const [sql] of db.powerQuery.mock.calls) {
    expect(sql).toContain('LEFT JOIN "WorkoutStreamV2"')
    expect(sql).toContain('cardinality(ws2.watts)')
  }
  expect(db.update.mock.calls).toEqual([[{ where: { id: 'w' }, data: { averageWatts: 70 } }]])
})

it('pages past completed FIT files before counting the limit and reads only eligible binaries', async () => {
  const row = (id: string, extrasMeta: unknown) => ({
    id,
    workoutId: id,
    workout: { streams: { id, extrasMeta } }
  })
  db.fitFiles
    .mockResolvedValueOnce([row('a', {})])
    .mockResolvedValueOnce([row('b', null)])
    .mockResolvedValue([])
  db.presence.mockResolvedValue(new Map(['a', 'b'].map((id) => [id, { id, workoutId: id }])))
  await fitExtras.parseAsync(['--limit', '1'], { from: 'user' })
  expect(db.fitFiles.mock.calls[1]?.[0]).toMatchObject({
    cursor: { id: 'a' },
    skip: 1,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  })
  expect(db.fitFiles.mock.calls[0]![0].select).not.toHaveProperty('fileData')
  expect(db.binary).toHaveBeenCalledExactlyOnceWith({
    where: { id: 'b' },
    select: { fileData: true }
  })
  expect(db.legacy).toHaveBeenCalledOnce()
})
