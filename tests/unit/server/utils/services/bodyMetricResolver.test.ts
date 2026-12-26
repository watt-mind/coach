import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bodyMetricResolver } from '../../../../../server/utils/services/bodyMetricResolver'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    wellness: {
      findFirst: vi.fn()
    },
    bodyMeasurementEntry: {
      findFirst: vi.fn(),
      findMany: vi.fn()
    }
  }
}))

describe('bodyMetricResolver', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('prefers profile weight when lock is enabled', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue({
      weight: 82,
      date: new Date('2026-03-01T00:00:00Z'),
      lastSource: 'oura'
    } as any)
    vi.mocked((prisma as any).bodyMeasurementEntry.findFirst).mockResolvedValue({
      value: 82,
      source: 'oura',
      recordedAt: new Date('2026-03-01T00:00:00Z')
    })

    const result = await bodyMetricResolver.resolveEffectiveWeight('user-1', {
      weight: 84.5,
      weightSourceMode: 'PROFILE_LOCK',
      weightUnits: 'Kilograms'
    })

    expect(result.value).toBe(84.5)
    expect(result.source.source).toBe('profile_locked')
  })

  it('prefers latest wellness weight in auto mode', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue({
      weight: 82,
      date: new Date('2026-03-01T00:00:00Z'),
      lastSource: 'oura'
    } as any)
    vi.mocked((prisma as any).bodyMeasurementEntry.findFirst).mockResolvedValue({
      value: 82,
      source: 'oura',
      recordedAt: new Date('2026-03-01T00:00:00Z')
    })

    const result = await bodyMetricResolver.resolveEffectiveWeight('user-1', {
      weight: 84.5,
      weightSourceMode: 'AUTO',
      weightUnits: 'Kilograms'
    })

    expect(result.value).toBe(82)
    expect(result.source.source).toBe('oura')
  })

  it('falls back to profile weight when no wellness weight exists', async () => {
    vi.mocked(prisma.wellness.findFirst).mockResolvedValue(null)
    vi.mocked((prisma as any).bodyMeasurementEntry.findMany).mockResolvedValue([])
    vi.mocked((prisma as any).bodyMeasurementEntry.findFirst).mockResolvedValue(null)

    const result = await bodyMetricResolver.resolveEffectiveWeight('user-1', {
      weight: 84.5,
      weightSourceMode: 'AUTO',
      weightUnits: 'Kilograms'
    })

    expect(result.value).toBe(84.5)
    expect(result.source.source).toBe('profile_manual')
  })

  it('prefers configured source over newer source using SQL findFirst without unbounded findMany', async () => {
    const entries = [
      {
        id: 'latest-intervals',
        metricKey: 'weight',
        value: 83,
        source: 'intervals',
        recordedAt: new Date('2026-03-03T00:00:00Z')
      },
      {
        id: 'older-withings',
        metricKey: 'weight',
        value: 82,
        source: 'withings',
        recordedAt: new Date('2026-03-01T00:00:00Z')
      }
    ]
    vi.mocked((prisma as any).bodyMeasurementEntry.findFirst).mockImplementation(
      async ({ where }: any) => {
        return (
          entries.find((e) => {
            if (where.source && typeof where.source === 'string' && e.source !== where.source)
              return false
            if (where.value?.gt !== undefined && !(e.value > where.value.gt)) return false
            return true
          }) || null
        )
      }
    )

    const result = await bodyMetricResolver.resolveEffectiveWeight('user-1', {
      weight: 84.5,
      weightSourceMode: 'AUTO',
      weightUnits: 'Kilograms',
      dashboardSettings: {
        bodyMetrics: {
          preferredSources: {
            weight: 'withings'
          }
        }
      }
    })

    expect(result.value).toBe(82)
    expect(result.source.source).toBe('withings')
    expect(result.preferredSource).toBe('withings')
    expect((prisma as any).bodyMeasurementEntry.findMany).not.toHaveBeenCalled()
  })
  it('excludes retired entries from history and preferred resolution, then uses profile fallback', async () => {
    const retired = {
      id: 'cleared',
      userId: 'user-1',
      metricKey: 'weight',
      value: 70,
      source: 'withings',
      recordedAt: new Date('2026-03-04'),
      isDeleted: true
    }
    const rows: any[] = [retired, { ...retired, id: 'fat', metricKey: 'body_fat_pct', value: 18 }]
    const select = (where: any) =>
      rows.filter((row) =>
        Object.entries(where).every(([key, value]: [string, any]) => {
          if (value === undefined || key === 'recordedAt') return true
          if (key === 'value' && typeof value === 'object' && value.gt !== undefined) {
            return row.value > value.gt
          }
          return row[key] === value
        })
      )
    vi.mocked(prisma.bodyMeasurementEntry.findMany).mockImplementation((async ({ where }: any) =>
      select(where)) as any)
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockImplementation(
      (async ({ where }: any) => select(where)[0] || null) as any
    )
    const user = {
      weight: 84.5,
      weightSourceMode: 'AUTO',
      dashboardSettings: {
        bodyMetrics: { preferredSources: { weight: 'withings', body_fat_pct: 'withings' } }
      }
    }
    const { bodyMeasurementRepository } =
      await import('../../../../../server/utils/repositories/bodyMeasurementRepository')
    expect(await bodyMeasurementRepository.listForUser('user-1')).toEqual([])
    expect(
      await bodyMeasurementRepository.listForUser('user-1', { includeDeleted: true })
    ).toHaveLength(2)
    expect((await bodyMetricResolver.resolveEffectiveWeight('user-1', user)).value).toBe(84.5)
    expect(
      await bodyMetricResolver.resolveLatestMeasurement('user-1', 'body_fat_pct', user)
    ).toBeNull()
    expect(prisma.bodyMeasurementEntry.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ userId: 'user-1', metricKey: 'weight', isDeleted: false })
      })
    )
  })
})

describe('bodyMetricResolver non-positive weights', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  const row = (value: number, source: string, day: string) => ({
    value,
    source,
    unit: 'kg',
    recordedAt: new Date(day)
  })
  const rows = [row(-70, 'withings', '2026-03-03'), row(71, 'withings', '2026-03-01')]
  const useRows = (list: ReturnType<typeof row>[]) => {
    vi.mocked(prisma.bodyMeasurementEntry.findMany).mockResolvedValue(list as any)
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockImplementation(
      (async ({ where }: any) =>
        list.find((entry) => !where.value || entry.value > where.value.gt) || null) as any
    )
  }
  const resolve = (preferred: string | null, weight = 84.5) =>
    bodyMetricResolver.resolveEffectiveWeight('user-1', {
      weight,
      weightSourceMode: 'AUTO',
      dashboardSettings: { bodyMetrics: { preferredSources: { weight: preferred } } }
    })

  it.each([null, 'withings'])(
    'falls back to the next valid entry (preferred source %s)',
    async (preferred) => {
      useRows(rows)

      expect((await resolve(preferred)).value).toBe(71)
    }
  )

  it('falls back to the profile, and ignores a non-positive profile weight', async () => {
    useRows([row(0, 'withings', '2026-03-03')])

    expect((await resolve(null)).value).toBe(84.5)
    expect((await resolve('profile', -1)).value).toBeNull()
  })
})
