import { expect, it, vi } from 'vitest'

import { wellnessTools } from '../../../../../server/utils/ai-tools/wellness'

const findMany = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { wellness: { findMany }, integration: { findUnique: async () => null } }
}))

it('tells the coach a low readiness on the scale it was entered on', async () => {
  const day = (source: string) => ({
    date: new Date('2026-03-08'),
    readiness: 8,
    lastSource: source,
    history: [{ source, changes: 'created' }]
  })
  findMany.mockResolvedValue([day('manual'), day('garmin')])

  const { get_wellness_metrics } = wellnessTools('user-1', 'UTC')
  const result: any = await get_wellness_metrics.execute!({ start_date: '2026-03-08' }, {} as any)

  expect(findMany.mock.calls[0]![0].select.history).toBe(true)
  expect(result.metrics.map((metric: any) => metric.recovery.readiness)).toEqual(['8%', '8/10'])
})

it('derives the hours of sleep from the seconds when a provider sent only those', async () => {
  const day = { date: new Date('2026-04-01'), sleepSecs: 27000 }
  findMany.mockResolvedValue([
    { ...day, sleepHours: null },
    { ...day, sleepHours: 6.8 },
    { ...day, sleepHours: 0, sleepSecs: 0 },
    // The athlete entered a night without sleep, and a device wrote other values since (CW-1588)
    {
      ...day,
      sleepHours: 0,
      sleepSecs: 0,
      lastSource: 'garmin',
      history: [
        { source: 'manual_edit', changedFields: ['sleepHours'], changes: {} },
        { source: 'garmin', changes: { hrv: { old: null, new: 50 } } }
      ]
    }
  ])

  const { get_wellness_metrics } = wellnessTools('user-1', 'UTC')
  const result: any = await get_wellness_metrics.execute!({ start_date: '2026-04-01' }, {} as any)

  expect(findMany.mock.lastCall![0].select.sleepSecs).toBe(true)
  expect(result.metrics.map((metric: any) => metric.sleep.hours)).toEqual([7.5, 6.8, null, 0])
})
