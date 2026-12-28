import { beforeEach, describe, expect, it, vi } from 'vitest'

const findUnique = vi.hoisted(() => vi.fn())
const findMany = vi.hoisted(() => vi.fn())
vi.mock('../../../../server/utils/db', () => ({
  prisma: { bodyMeasurementEntry: { findMany } }
}))
vi.mock('../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'user-1' } })
}))
vi.mock('../../../../server/utils/readiness-scale', () => ({
  getReadinessScale: async () => null
}))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getUserTimezone', async () => 'UTC')
vi.stubGlobal('getUserLocalDate', () => new Date('2026-11-08T00:00:00Z'))
vi.stubGlobal('prisma', { wellness: { findUnique } })

const handler = (await import('../../../../server/api/metrics/today.get')).default as any

describe("today's metrics", () => {
  beforeEach(() => findUnique.mockReset())

  it.each([
    [7, 'garmin', 10],
    [7, 'manual_edit', 100],
    [70, 'garmin', 100]
  ])('tells what a readiness of %i from %s is out of', async (readiness, source, outOf) => {
    const history = [{ source, changes: { readiness: { old: null, new: readiness } } }]
    findUnique.mockResolvedValue({ id: 'w1', readiness, history })
    expect(await handler({})).toMatchObject({ readiness, readinessOutOf: outOf })
  })

  it('answers a day without readiness, or without a record, as it is', async () => {
    findUnique.mockResolvedValueOnce({ id: 'w1', readiness: null })
    expect(await handler({})).toEqual({ id: 'w1', readiness: null })
    findUnique.mockResolvedValueOnce(null)
    expect(await handler({})).toBeNull()
  })
})

describe("today's weight", () => {
  it('is gone once its reading was deleted in Measurements', async () => {
    const date = new Date('2026-11-08T00:00:00Z')
    findMany
      .mockResolvedValueOnce([
        {
          id: 'm1',
          metricKey: 'weight',
          value: 80,
          recordedAt: date,
          source: 'withings',
          sourceRefId: 'w1',
          isDeleted: true
        }
      ])
      .mockResolvedValueOnce([])
    findUnique.mockResolvedValueOnce({ id: 'w1', date, weight: 80, readiness: null })

    expect(await handler({})).toMatchObject({ weight: null })
  })
})
