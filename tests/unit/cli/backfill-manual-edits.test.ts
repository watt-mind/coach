import { beforeEach, expect, it, vi } from 'vitest'
import type { Command } from 'commander'
import backfillElevationGainCommand from '../../../cli/backfill/elevation-gain'
import backfillFeelCommand from '../../../cli/backfill/feel'
import backfillMetricsCommand from '../../../cli/backfill/metrics'

const db = vi.hoisted(() => ({
  workouts: [] as Record<string, unknown>[],
  update: vi.fn(),
  queryRaw: vi.fn(async (_sql: TemplateStringsArray) => [])
}))

vi.mock('@prisma/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@prisma/client')>()),
  PrismaClient: class {
    workout = { findMany: async () => db.workouts, update: db.update }
    $queryRaw = db.queryRaw
    $disconnect = async () => {}
  }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      end = async () => {}
    }
  }
}))

const run = (command: Command) => command.parseAsync([], { from: 'user' })

beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'postgresql://test')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(process.stdout, 'write').mockReturnValue(true)
  db.update.mockReset()
})

it('leaves a corrected TSS alone when it fills the metrics', async () => {
  const rawJson = { icu_training_load: 80, strain_score: 90 }
  const workout = { source: 'intervals', tss: 55, strainScore: null, rawJson }
  db.workouts = [
    { ...workout, id: 'edited', manuallyEditedFields: ['tss', 'trainingLoad'] },
    { ...workout, id: 'imported', manuallyEditedFields: [] }
  ]

  await run(backfillMetricsCommand)

  expect(db.update.mock.calls).toEqual([
    [{ where: { id: 'edited' }, data: { strainScore: 90 } }],
    [{ where: { id: 'imported' }, data: { strainScore: 90, tss: 80 } }]
  ])
})

it('leaves a corrected feel alone', async () => {
  const workout = {
    source: 'intervals',
    userId: 'user-1',
    title: 'Ride',
    date: new Date('2026-03-10'),
    feel: 1,
    rawJson: { id: 'i1', type: 'Ride', start_date: '2026-03-10T10:00:00Z', feel: 2 }
  }
  db.workouts = [
    { ...workout, id: 'edited', manuallyEditedFields: ['feel'] },
    { ...workout, id: 'imported', manuallyEditedFields: [] }
  ]

  await run(backfillFeelCommand)

  expect(db.update.mock.calls.map(([args]) => args.where.id)).toEqual(['imported'])
})

it('looks for no corrected elevation gain', async () => {
  await run(backfillElevationGainCommand)

  expect(db.queryRaw.mock.calls[0]![0].join('?')).toContain(
    `('elevationGain' = ANY(w."manuallyEditedFields")) IS NOT TRUE`
  )
})
