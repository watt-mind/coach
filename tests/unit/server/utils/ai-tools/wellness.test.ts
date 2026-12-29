import { afterEach, describe, expect, it, vi } from 'vitest'

import { isWriteRefusal } from '../../../../../server/utils/ai-tools/write-refusal'
import { wellnessTools } from '../../../../../server/utils/ai-tools/wellness'

const saveWellnessDay = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/services/wellnessDayService', () => ({ saveWellnessDay }))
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

  const { get_wellness_metrics } = wellnessTools('user-1', 'UTC', { aiRequireToolApproval: true })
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

  const { get_wellness_metrics } = wellnessTools('user-1', 'UTC', { aiRequireToolApproval: true })
  const result: any = await get_wellness_metrics.execute!({ start_date: '2026-04-01' }, {} as any)

  expect(findMany.mock.lastCall![0].select.sleepSecs).toBe(true)
  expect(result.metrics.map((metric: any) => metric.sleep.hours)).toEqual([7.5, 6.8, null, 0])
})

describe('the values of a day', () => {
  const tool = (aiRequireToolApproval = true) =>
    wellnessTools('user-1', 'America/Los_Angeles', { aiRequireToolApproval }).update_daily_wellness
  const parse = (input: object) => (tool().inputSchema as any).parse(input)
  const run = (input: object) => tool().execute!(parse(input), {} as any)

  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('are saved as entered by the athlete, on their day', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-08T03:00:00Z') })
    const result = await run({ sleep_hours: 0, resting_hr: 48, stress: 8 })
    expect(saveWellnessDay).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      new Date('2026-03-07T00:00:00Z'),
      { sleepHours: 0, restingHr: 48, stress: 8 },
      { source: 'manual', isAthlete: true }
    )
    expect(result).toMatchObject({ success: true, date: '2026-03-07', values: { sleep_hours: 0 } })
  })

  it.each([
    [{ date: '2026-02-30', mood: 5 }],
    [{ date: '2199-01-01', mood: 5 }],
    [{ date: '2026-03-01' }]
  ])('are refused for %j, without an approval', async (input) => {
    expect(await (tool() as any).needsApproval(parse(input))).toBe(false)
    expect(isWriteRefusal(await run(input))).toBe(true)
    expect(saveWellnessDay).not.toHaveBeenCalled()
  })

  it('are refused when the service finds one impossible', async () => {
    saveWellnessDay.mockRejectedValueOnce(
      Object.assign(new Error('Some of the values cannot be right.'), { statusCode: 400 })
    )
    const result = await run({ sleep_hours: 75 })
    expect(isWriteRefusal(result)).toBe(true)
    expect(result).toMatchObject({ error: expect.stringContaining('Nothing was saved') })
  })

  it.each([{ mood: 0 }, { stress: 11 }, { fatigue: 5.5 }])(
    'do not take a rating of %j',
    (input) => {
      expect(() => parse(input)).toThrow()
    }
  )

  it.each([true, false])('ask for approval when the athlete wants that: %s', async (required) => {
    expect(await (tool(required) as any).needsApproval(parse({ mood: 5 }))).toBe(required)
  })
})
