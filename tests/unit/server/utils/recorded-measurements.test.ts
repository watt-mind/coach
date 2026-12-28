import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bodyMetricResolver } from '../../../../server/utils/services/bodyMetricResolver'
import { isLaterMeasurement, isRecordedByNow } from '../../../../server/utils/recorded-measurements'
import { prisma } from '../../../../server/utils/db'

vi.mock('../../../../server/utils/db', () => ({
  prisma: { bodyMeasurementEntry: { findFirst: vi.fn() }, user: { findUnique: vi.fn() } }
}))

const now = new Date('2026-12-26T18:00:00Z')
const entry = (recordedAt: string, value: number, source = 'manual_measurement') => ({
  recordedAt: new Date(recordedAt),
  value,
  source,
  sourceRefType: null
})

describe('the newest of a wellness day and a timed measurement', () => {
  it('is the later day of the athlete in Honolulu', async () => {
    const rows = [
      { ...entry('2026-01-02T09:00:00Z', 70), sourceRefType: null },
      { ...entry('2026-01-02T00:00:00Z', 72, 'oura'), sourceRefType: 'wellness' }
    ]
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockImplementation((async ({ where }: any) =>
      rows.find((row) =>
        where.AND[0].sourceRefType === 'wellness'
          ? row.sourceRefType === 'wellness'
          : !where.AND[0].OR || row.sourceRefType !== 'wellness'
      )) as any)
    vi.mocked((prisma as any).user.findUnique).mockResolvedValue({ timezone: 'Pacific/Honolulu' })

    const result = await bodyMetricResolver.resolveEffectiveWeight('user-1', {
      weight: 70,
      dashboardSettings: {}
    })

    expect(result.value).toBe(72)
  })
})

describe('measurements dated ahead', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now })
    // Newest first, filtered the way the database would filter on recordedAt
    const rows = [
      entry('2027-01-02T08:00:00Z', 80),
      entry('2026-12-26T17:00:00Z', 71),
      entry('2026-12-20T08:00:00Z', 70, 'withings')
    ]
    vi.mocked(prisma.bodyMeasurementEntry.findFirst).mockImplementation((async ({ where }: any) =>
      rows.find(
        (row) =>
          (!where.OR || row.recordedAt <= where.OR[0].recordedAt.lte) &&
          (!where.source || row.source === where.source)
      )) as any)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([undefined, 'manual'])('are not the current weight (preferred: %s)', async (source) => {
    const result = await bodyMetricResolver.resolveEffectiveWeight('user-1', {
      weight: 70,
      dashboardSettings: source ? { bodyMetrics: { preferredSources: { weight: source } } } : {}
    })

    expect(result.value).toBe(71)
  })

  it('does not count a wellness day the athlete has not reached', () => {
    const day = { recordedAt: new Date('2026-12-27T00:00:00Z'), sourceRefType: 'wellness' }

    expect(isRecordedByNow(day, 'Pacific/Honolulu', new Date('2026-12-27T01:00:00Z'))).toBe(false)
    expect(isRecordedByNow(day, 'Pacific/Honolulu', new Date('2026-12-27T10:00:00Z'))).toBe(true)
  })

  it('counts the wellness day that has already started east of UTC', () => {
    const day = { recordedAt: new Date('2026-12-27T00:00:00Z'), sourceRefType: 'wellness' }

    expect(isRecordedByNow(day, 'Pacific/Auckland', now)).toBe(true)
    expect(isRecordedByNow({ ...day, sourceRefType: null }, 'Pacific/Auckland', now)).toBe(false)
  })
})

describe('a wellness day beside a measurement with a time', () => {
  const day = (date: string) => ({ recordedAt: new Date(date), sourceRefType: 'wellness' })
  const timed = (date: string) => ({ recordedAt: new Date(date), sourceRefType: null })

  it('is newer on a later day, also with the earlier timestamp', () => {
    // 23:00 on January 1 in Honolulu
    const evening = timed('2026-01-02T09:00:00Z')
    expect(isLaterMeasurement(day('2026-01-02T00:00:00Z'), evening, 'Pacific/Honolulu')).toBe(true)
  })

  it('does not look up the local day of measurements that are far apart', () => {
    const format = vi.spyOn(Intl.DateTimeFormat.prototype, 'formatToParts')
    const [old, recent] = [timed('2025-01-01T12:00:00Z'), timed('2026-01-02T12:00:00Z')]
    expect(isLaterMeasurement(old, recent, 'Asia/Tokyo')).toBe(false)
    expect(isLaterMeasurement(recent, old, 'Asia/Tokyo')).toBe(true)
    expect(format).not.toHaveBeenCalled()
    format.mockRestore()
  })

  it('gives way to the measurement with a time of the same day', () => {
    // 08:00 on January 2 in Tokyo
    const morning = timed('2026-01-01T23:00:00Z')
    expect(isLaterMeasurement(morning, day('2026-01-02T00:00:00Z'), 'Asia/Tokyo')).toBe(true)
    expect(isLaterMeasurement(day('2026-01-02T00:00:00Z'), morning, 'Asia/Tokyo')).toBe(false)
  })
})
