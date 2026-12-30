import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { buildEfficiencyTrendData } from '../../../../../server/utils/efficiency-trends'

vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('h3', () => ({
  defineEventHandler: (fn: unknown) => fn,
  getQuery: (event: any) => ({ days: '90', sport: event.sport }),
  createError: (err: any) => err
}))

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } })
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC')
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: vi.fn()
  }
}))

describe('GET /api/scores/efficiency-trends', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it.each([
    ['Run', ['Run', 'TrailRun', 'VirtualRun'], 'Ride'],
    ['TrailRun', ['TrailRun'], 'Run']
  ])('filters SQL by %s', async (sport, types, other) => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([])
    const handler = (await import('../../../../../server/api/scores/efficiency-trends.get'))
      .default as any
    await handler({ sport })
    const sql = vi.mocked(prisma.$queryRaw).mock.calls[0]![0] as any
    const filter = sql.values.find(Array.isArray)
    expect(filter).toEqual(expect.arrayContaining(types))
    expect(filter).not.toContain(other)
  })

  it('names the kind of sport that was chosen, not the whole sport', async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        id: 'w',
        date: new Date(),
        type: 'TrailRun',
        durationSec: 3600,
        averageHr: 140,
        distanceMeters: 9000
      }
    ])
    const handler = (await import('../../../../../server/api/scores/efficiency-trends.get'))
      .default as any
    expect(await handler({ sport: 'TrailRun' })).toMatchObject({ sport: 'TrailRun', total: 1 })
    expect(await handler({ sport: 'all' })).toMatchObject({ sport: 'Run', total: 1 })
  })

  it('extracts decoupling via $queryRaw without loading full rawJson and matches buildEfficiencyTrendData', async () => {
    const d1 = new Date('2026-12-10T08:00:00.000Z')
    const d2 = new Date('2026-12-12T08:00:00.000Z')

    vi.mocked(prisma.$queryRaw).mockResolvedValue([
      {
        id: 'w1',
        date: d1,
        type: 'Ride',
        durationSec: 3600,
        normalizedPower: 220,
        averageWatts: 210,
        averageHr: 145,
        rawDecoupling: 3.4,
        rawAerobicDecoupling: null
      },
      {
        id: 'w2',
        date: d2,
        type: 'Ride',
        durationSec: 3600,
        normalizedPower: null,
        averageWatts: 200,
        averageHr: 140,
        rawDecoupling: 2.1,
        rawAerobicDecoupling: 4.5
      }
    ] as any)

    const handler = (await import('../../../../../server/api/scores/efficiency-trends.get'))
      .default as any
    const result = await handler({})

    const expected = buildEfficiencyTrendData([
      {
        id: 'w1',
        date: d1,
        normalizedPower: 220,
        averageWatts: 210,
        averageHr: 145,
        rawJson: { decoupling: 3.4, hugeBlob: 'ignored' }
      },
      {
        id: 'w2',
        date: d2,
        normalizedPower: null,
        averageWatts: 200,
        averageHr: 140,
        rawJson: { decoupling: 2.1, aerobic_decoupling: 4.5 }
      }
    ])

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1)
    expect(result.trends).toEqual(expected)
  })
})
