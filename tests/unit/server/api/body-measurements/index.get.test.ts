import { it, expect, vi } from 'vitest'
const db = vi.hoisted(() => ({
  bodyMeasurementEntry: { findMany: vi.fn(async () => []) },
  $queryRaw: vi.fn()
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: db }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'athlete' })
}))
vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('getQuery', () => ({
  limit: 250,
  historySource: 'manual',
  historyMetricKey: 'height'
}))
it('limits history and reads latest values independently of the page filter', async () => {
  const weight = { metricKey: 'weight', recordedAt: new Date(), source: 'manual_edit', value: 72 }
  db.$queryRaw.mockResolvedValue([weight])
  const handler = (await import('../../../../../server/api/body-measurements/index.get')).default
  const result = await handler({} as any)
  expect(db.bodyMeasurementEntry.findMany).toHaveBeenCalledOnce()
  expect(db.bodyMeasurementEntry.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      take: 251,
      where: expect.objectContaining({
        metricKey: 'height',
        source: { in: expect.arrayContaining(['manual_edit']) }
      })
    })
  )
  expect(db.$queryRaw).toHaveBeenCalledOnce()
  expect(db.$queryRaw.mock.calls[0]![0].sql).toContain('DISTINCT ON ("metricKey", "source")')
  expect(result.latestByMetricSource.weight?.manual).toEqual(weight)
  expect(result.latestByMetric.weight).toEqual(weight)
})
