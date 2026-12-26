import { expect, it, vi } from 'vitest'
import scores from '../../../cli/backfill/wellness-scores'

const db = vi.hoisted(() => ({ findMany: vi.fn(), update: vi.fn() }))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    wellness = { ...db, count: async () => 5 }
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
