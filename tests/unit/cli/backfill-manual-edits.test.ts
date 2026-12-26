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

it('keeps merged feel when the source has none and rounds imported feel', async () => {
  db.workouts = [null, 2.4].map((feel, i) => ({
    id: String(i),
    userId: 'u',
    feel: 1,
    manuallyEditedFields: [],
    rawJson: { id: 'i1', type: 'Ride', start_date: '2026-03-10T10:00:00Z', feel }
  }))
  await run(backfillFeelCommand)
  expect(db.update.mock.calls).toEqual([[{ where: { id: '1' }, data: { feel: 4 } }]])
})
it('ignores null metrics and rounds only integer columns, including a fallback W prime', async () => {
  const base = {
    source: 'intervals',
    hrLoad: 55,
    workAboveFtp: 100,
    wBalDepletion: 40,
    carbsUsed: 70,
    wPrime: 9
  }
  db.workouts = [
    {
      ...base,
      id: 'a',
      rawJson: {
        hr_load: null,
        icu_joules_above_ftp: null,
        icu_max_wbal_depletion: null,
        carbs_used: null,
        icu_pm_w_prime: null,
        icu_rolling_w_prime: 10.7
      }
    },
    {
      ...base,
      id: 'b',
      rawJson: {
        hr_load: 54.5,
        icu_joules_above_ftp: 105.2,
        icu_max_wbal_depletion: 41.8,
        carbs_used: 0,
        icu_pm_w_prime: 20.9
      }
    }
  ]
  await run(backfillMetricsCommand)
  expect(db.update.mock.calls.map(([args]) => args.data)).toEqual([
    { wPrime: 11 },
    { hrLoad: 54.5, workAboveFtp: 105, wBalDepletion: 42, carbsUsed: 0, wPrime: 21 }
  ])
})
