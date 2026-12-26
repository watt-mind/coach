import oura from '../../../cli/backfill/wellness-oura'
import { expect, it, vi } from 'vitest'
import scores from '../../../cli/backfill/wellness-scores'

const db = vi.hoisted(() => ({ findMany: vi.fn(), update: vi.fn() }))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    wellness = { ...db, findFirst: vi.fn(), count: async () => 5 }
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

it('only repairs supported rows using their own scales and earlier raw observations', async () => {
  vi.stubEnv('DATABASE_URL', 'mock')
  const date = new Date('2025-03-01')
  const row = (id: string, lastSource: string, rawJson: unknown, readinessScale?: string) => ({
    id,
    userId: id,
    date,
    lastSource,
    rawJson,
    user: { integrations: [{ settings: { readinessScale } }] }
  })
  db.findMany
    .mockResolvedValueOnce([
      row('a', 'intervals', { readiness: 7 }, 'HRV4TRAINING'),
      row('b', 'intervals', { readiness: 3 }, 'POLAR'),
      row('c', 'intervals', { readiness: 7.25 }, 'TEN_POINT'),
      row('d', 'oura', { dailyReadiness: { score: 83 } }),
      row('e', 'garmin', { readiness: 50 }),
      row('f', 'oura', { readiness: 80 })
    ])
    .mockResolvedValueOnce([{ rawJson: { readiness: 8 } }, { rawJson: { readiness: 6 } }])
  await scores.parseAsync([], { from: 'user' })
  expect(db.findMany.mock.calls[1]![0].where).toMatchObject({ userId: 'a', date: { lt: date } })
  expect(
    db.update.mock.calls.map(([{ where, data }]) => [where.id, data.readiness, data.recoveryScore])
  ).toEqual([
    ['a', 51, 51],
    ['b', 5, 50],
    ['c', 7, 73],
    ['d', 8, 83]
  ])
})

it.each([scores, oura])(
  'respects athlete corrections while filling unedited Oura scores',
  async (command) => {
    vi.stubEnv('DATABASE_URL', 'mock')
    vi.clearAllMocks()
    db.findMany.mockResolvedValueOnce([
      {
        id: 'edited',
        userId: 'u',
        date: new Date('2026-01-03'),
        lastSource: 'oura',
        rawJson: { dailyReadiness: { score: 83 } },
        readiness: 2,
        history: [{ source: 'manual_edit', changedFields: ['readiness'] }]
      }
    ])
    await command.parseAsync([], { from: 'user' })
    expect(db.update).toHaveBeenCalledOnce()
    const data = db.update.mock.calls[0]![0].data
    expect(data).not.toHaveProperty('readiness')
    expect(data.recoveryScore).toBe(83)
  }
)
it('includes earlier raw readiness when another provider wrote last', async () => {
  vi.stubEnv('DATABASE_URL', 'mock')
  vi.clearAllMocks()
  db.findMany
    .mockResolvedValueOnce([
      {
        id: 'current',
        userId: 'u',
        date: new Date('2026-01-03'),
        lastSource: 'intervals',
        rawJson: { readiness: 7, mood: 1 },
        user: { integrations: [{ settings: { readinessScale: 'HRV4TRAINING' } }] },
        history: [{ athleteEntry: true, changes: { mood: { new: 3 } } }],
        mood: 3
      }
    ])
    .mockImplementationOnce(async ({ where }) =>
      where.lastSource ? [] : [{ rawJson: { readiness: 8 } }, { rawJson: { readiness: 6 } }]
    )
  await scores.parseAsync([], { from: 'user' })
  expect(db.update.mock.calls.map(([args]) => args.data)).toEqual([
    { readiness: 51, recoveryScore: 51 }
  ])
})
