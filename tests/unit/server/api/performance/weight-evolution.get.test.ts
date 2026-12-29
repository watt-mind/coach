import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getUserLocalDate } from '../../../../../server/utils/date'
import { prisma } from '../../../../../server/utils/db'
import { requireAuth } from '../../../../../server/utils/auth-guard'

vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: any) => fn,
  getQuery: (event: any) => event.query || {}
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC'),
  getUserLocalDate: vi.fn(() => new Date('2026-03-10T00:00:00.000Z'))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    wellness: { findMany: vi.fn() },
    bodyMeasurementEntry: { findFirst: vi.fn(), findMany: vi.fn() }
  }
}))

const entry = (day: string, value: number, extra: object = {}) => ({
  value,
  source: 'withings',
  recordedAt: new Date(`${day}T07:00:00.000Z`),
  isDeleted: false,
  isDuplicate: false,
  sourceRefType: null,
  sourceRefId: null,
  ...extra
})
const fromWellness = (id: string) => ({ sourceRefType: 'wellness', sourceRefId: id })
const wellness = (id: string, day: string, weight: number) => ({
  id,
  date: new Date(`${day}T00:00:00.000Z`),
  weight
})

// `entries` are newest first, as the repository orders them.
async function run(entries: any[], rows: any[] = [], preferred: string | null = null) {
  vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue(entries as any)
  vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue(
    (entries.find((e) => !e.isDeleted) || null) as any
  )
  vi.mocked(prisma.wellness.findMany).mockResolvedValue(rows as any)
  vi.mocked(prisma.user.findUnique).mockResolvedValue({
    dashboardSettings: { bodyMetrics: { preferredSources: { weight: preferred } } }
  } as any)
  const handler = (await import('../../../../../server/api/performance/weight-evolution.get'))
    .default as any
  const result = await handler({})
  return result.data.map((point: any) => [point.date.toISOString().slice(0, 10), point.weight])
}

describe('GET /api/performance/weight-evolution', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1', weight: 85 } as any)
  })

  it("groups timed measurements by the athlete's day and wellness entries by theirs", async () => {
    vi.mocked(requireAuth).mockResolvedValue({
      id: 'user-1',
      weight: 85,
      timezone: 'Asia/Tokyo'
    } as any)
    const at = (recordedAt: string) => ({ recordedAt: new Date(recordedAt) })

    const data = await run([
      entry('', 69, { ...fromWellness('w-1'), ...at('2026-03-09T00:00:00Z') }),
      // 07:00 on March 8 and 20:00 on March 7 in Tokyo
      entry('', 70, at('2026-03-07T22:00:00Z')),
      entry('', 71, at('2026-03-07T11:00:00Z'))
    ])

    expect(data).toEqual([
      ['2026-03-07', 71],
      ['2026-03-08', 70],
      ['2026-03-09', 69]
    ])
  })

  it('starts a year of weight history on February 28 when today is leap day', async () => {
    vi.mocked(getUserLocalDate).mockImplementation(() => new Date('2028-02-29'))
    try {
      expect(await run([entry('2027-02-28', 78), entry('2027-02-27', 79)])).toEqual([
        ['2027-02-28', 78]
      ])
    } finally {
      vi.mocked(getUserLocalDate).mockReset()
    }
  })

  it.each(['ALL', '3650'])(
    'includes measurements more than ten years old for %s',
    async (months) => {
      const old = entry('2011-06-15', 90)
      await run([entry('2026-03-09', 76), old])
      const { default: handler } =
        await import('../../../../../server/api/performance/weight-evolution.get')
      const result = await (handler as any)({ query: { months } })

      expect(result.data.map((point: any) => point.weight)).toEqual([90, 76])
      expect(result.summary).toMatchObject({ starting: 90, change: -14 })
      const wellness = vi.mocked(prisma.wellness.findMany).mock.lastCall?.[0]
      expect((wellness?.where?.date as any).gte?.getTime() ?? 0).toBeLessThan(
        old.recordedAt.getTime()
      )
    }
  )

  it('ignores a later clock time today while keeping a wellness reading for today', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-10T09:00:00Z') })
    try {
      const data = await run([
        entry('2026-03-10', 100, { recordedAt: new Date('2026-03-10T15:00:00Z') }),
        entry('2026-03-10', 74, fromWellness('today')),
        entry('2026-03-09', 75)
      ])
      expect(data).toEqual([
        ['2026-03-09', 75],
        ['2026-03-10', 74]
      ])
    } finally {
      vi.useRealTimers()
    }
  })

  it('moves a point to its corrected date', async () => {
    const data = await run(
      [entry('2026-03-02', 80, fromWellness('w-1'))],
      [wellness('w-1', '2026-03-05', 80)]
    )

    expect(data).toEqual([['2026-03-02', 80]])
  })

  it('does not bring a deleted entry back through Wellness', async () => {
    const data = await run(
      [
        entry('2026-03-05', 99, { ...fromWellness('w-2'), isDeleted: true }),
        entry('2026-03-01', 80)
      ],
      [wellness('w-2', '2026-03-05', 99)]
    )

    expect(data).toEqual([['2026-03-01', 80]])
  })

  it('takes the preferred source on days that have it, else the latest entry', async () => {
    const data = await run(
      [
        entry('2026-03-05', 82, { source: 'intervals' }),
        entry('2026-03-03', 83, { source: 'intervals' }),
        entry('2026-03-03', 81)
      ],
      [],
      'withings'
    )

    expect(data).toEqual([
      ['2026-03-03', 81],
      ['2026-03-05', 82]
    ])
  })

  it('keeps Wellness-only days and does not repeat the current weight today', async () => {
    const data = await run([entry('2026-03-05', 80)], [wellness('w-3', '2026-03-01', 78)])

    expect(data).toEqual([
      ['2026-03-01', 78],
      ['2026-03-05', 80]
    ])
  })

  it('appends today when the current weight comes from the profile', async () => {
    const data = await run([], [wellness('w-3', '2026-03-01', 78)], 'profile')

    expect(data).toEqual([
      ['2026-03-01', 78],
      ['2026-03-10', 85]
    ])
  })
})

it('gives the summary in pounds to an athlete who uses them', async () => {
  vi.clearAllMocks()
  vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1', weightUnits: 'Pounds' } as any)
  vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue([
    entry('2026-03-09', 76),
    entry('2026-03-01', 80)
  ] as any)
  vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockResolvedValue(entry('2026-03-09', 76) as any)
  vi.mocked(prisma.wellness.findMany).mockResolvedValue([])
  vi.mocked(prisma.user.findUnique).mockResolvedValue({ dashboardSettings: {} } as any)
  const { default: handler } =
    await import('../../../../../server/api/performance/weight-evolution.get')

  const { summary } = await (handler as any)({})

  expect(summary).toMatchObject({ starting: 176.4, current: 167.6, change: -8.8, unit: 'Pounds' })
})
