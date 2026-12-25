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
