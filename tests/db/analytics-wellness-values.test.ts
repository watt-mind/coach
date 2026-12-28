import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  analyticsRepository,
  type AnalyticsQueryOptions
} from '../../server/utils/repositories/analyticsRepository'
import { wellnessFieldSql } from '../../server/utils/analytics/wellness-values'

const userId = 'analytics-wellness-values'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })

const chart = (
  field: string,
  filters?: AnalyticsQueryOptions['filters'],
  week = ['2026-11-02', '2026-11-08']
) =>
  analyticsRepository.query(userId, {
    source: 'wellness',
    scope: { target: 'self' },
    timeRange: {
      startDate: new Date(`${week[0]}T00:00:00.000Z`),
      endDate: new Date(`${week[1]}T23:59:59.999Z`)
    },
    grouping: 'weekly',
    metrics: [{ field, aggregation: 'avg' }],
    filters
  })

beforeAll(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'wellness-values@example.test' } })
  const day = (date: string, data: object) => ({ userId, date: new Date(date), ...data })
  await prisma.wellness.createMany({
    data: [
      day('2026-11-02', { id: 'wv-corrected', weight: 90, readiness: 8, lastSource: 'garmin' }),
      day('2026-11-03', { id: 'wv-plain', weight: 70, readiness: 60, recoveryScore: 42 }),
      day('2026-11-04', { id: 'wv-deleted', weight: 100 }),
      day('2026-11-05', { id: 'wv-none', weight: 0 }),
      day('2026-11-16', { id: 'wv-moved', weight: 80 }),
      day('2026-11-18', { id: 'wv-zero', weight: 0 })
    ]
  })
  const measurement = (sourceRefId: string, date: string, data: object) => ({
    userId,
    recordedAt: new Date(date),
    metricKey: 'weight',
    value: 0,
    unit: 'kg',
    source: 'garmin',
    sourceRefType: 'wellness',
    sourceRefId,
    ...data
  })
  await prisma.bodyMeasurementEntry.createMany({
    data: [
      measurement('wv-corrected', '2026-11-02', {
        value: 70,
        customMetrics: { userEdited: true, previousValues: [90] }
      }),
      measurement('wv-deleted', '2026-11-04', { value: 100, isDeleted: true }),
      measurement('wv-moved', '2026-11-17', { value: 80, customMetrics: { userEdited: true } })
    ]
  })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

describe('wellness charts (CW-1458)', () => {
  it('averages the weight as corrected and deleted in Measurements', async () => {
    expect((await chart('weight')).datasets[0]!.data).toEqual([70])
  })

  it('shows a weight that was moved to a day without a record', async () => {
    const week = ['2026-11-16', '2026-11-22']
    expect((await chart('weight', undefined, week)).datasets[0]!.data).toEqual([80])
    const heavy = [{ field: 'weight', operator: 'gt' as const, value: 75 }]
    expect((await chart('weight', heavy, week)).datasets[0]!.data).toEqual([80])
  })

  it('shows a weight that was moved to a day with an old zero', async () => {
    const measurement = { sourceRefId: 'wv-moved', userId }
    const move = (day: string) =>
      prisma.bodyMeasurementEntry.updateMany({
        where: measurement,
        data: { recordedAt: new Date(day) }
      })
    await move('2026-11-18')
    try {
      expect(
        (await chart('weight', undefined, ['2026-11-16', '2026-11-22'])).datasets[0]!.data
      ).toEqual([80])
    } finally {
      await move('2026-11-17')
    }
  })

  it('takes no zero for a weight', async () => {
    const zeros = await chart('weight', [{ field: 'weight', operator: 'lt', value: 10 }])
    expect(zeros.datasets).toEqual([expect.objectContaining({ data: [] })])
  })

  it('looks for the corrections of all athletes at once', async () => {
    const find = vi.spyOn(prisma.bodyMeasurementEntry, 'findMany')
    const range = { startDate: new Date('2026-11-02'), endDate: new Date('2026-11-08') }
    await wellnessFieldSql(['athlete-1', 'athlete-2', 'athlete-3'], range, ['weight'])
    expect(find).toHaveBeenCalledTimes(1)
    find.mockRestore()
  })

  it('filters by the corrected weight', async () => {
    const filtered = await chart('weight', [{ field: 'weight', operator: 'gt', value: 80 }])
    expect(filtered.datasets).toEqual([expect.objectContaining({ data: [] })])
  })

  it('charts readiness in percent, whatever scale it was stored in', async () => {
    expect((await chart('readiness')).datasets[0]!.data).toEqual([70])
  })
})
