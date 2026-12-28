import { afterEach, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { bodyMeasurementRepository } from '../../server/utils/repositories/bodyMeasurementRepository'

const userId = 'latest-measurements-user'
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getQuery', () => ({ limit: 1 }))
vi.mock('../../server/utils/auth-guard', () => ({ requireAuth: async () => ({ id: userId }) }))
const history = (await import('../../server/api/body-measurements/index.get')).default
afterEach(() => prisma.user.deleteMany({ where: { id: userId } }))

it('selects one latest row per raw source and resolves ties across source aliases before pagination', async () => {
  await prisma.user.create({ data: { id: userId, email: userId + '@example.com' } })
  const row = (id: string, source: string) => ({
    id,
    userId,
    metricKey: 'weight',
    recordedAt: new Date('2025-03-01'),
    value: 70,
    unit: 'kg',
    source
  })
  await prisma.bodyMeasurementEntry.createMany({
    data: [
      row('a', 'manual'),
      row('b', 'manual'),
      row('c', 'manual_edit'),
      row('d', 'oauth:one'),
      row('e', 'oauth:two'),
      { ...row('f', 'oauth:one'), isDeleted: true },
      { ...row('g', 'manual'), recordedAt: new Date('2100-01-01') },
      { ...row('h', 'manual'), metricKey: 'height', unit: 'cm', value: 180 }
    ]
  })
  const rows = await bodyMeasurementRepository.latestPerSource(userId, { metricKey: 'weight' })
  expect(rows.map((row) => row.id)).toEqual(['e', 'd', 'c', 'b'])
  const result = await history({} as any)
  expect(result.items).toHaveLength(1)
  expect(result.latestByMetricSource.weight).toMatchObject({
    manual: { id: 'c' },
    oauth: { id: 'e' }
  })
  expect(result.latestByMetric).toMatchObject({ height: { id: 'h' }, weight: { id: 'e' } })
})
