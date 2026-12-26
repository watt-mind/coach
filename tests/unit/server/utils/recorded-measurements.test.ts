import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { bodyMetricResolver } from '../../../../server/utils/services/bodyMetricResolver'
import { isRecordedByNow } from '../../../../server/utils/recorded-measurements'
import { prisma } from '../../../../server/utils/db'

vi.mock('../../../../server/utils/db', () => ({
  prisma: { bodyMeasurementEntry: { findFirst: vi.fn() } }
}))

const now = new Date('2026-12-26T18:00:00Z')
const entry = (recordedAt: string, value: number, source = 'manual_measurement') => ({
  recordedAt: new Date(recordedAt),
  value,
  source,
  sourceRefType: null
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

  it('counts the wellness day that has already started east of UTC', () => {
    const day = { recordedAt: new Date('2026-12-27T00:00:00Z'), sourceRefType: 'wellness' }

    expect(isRecordedByNow(day, now)).toBe(true)
    expect(isRecordedByNow({ ...day, sourceRefType: null }, now)).toBe(false)
  })
})
