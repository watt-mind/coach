import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('getRouterParam', (_event: any, name: string) =>
  name === 'wellnessId' ? '2026-03-08' : undefined
)

const h = vi.hoisted(() => ({
  findFirst: vi.fn(),
  getForUser: vi.fn(),
  dailyMetric: vi.fn(),
  integration: vi.fn()
}))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    bodyMeasurementEntry: { findMany: async () => [] },
    dailyMetric: { findFirst: h.dailyMetric, findMany: async () => [] },
    integration: { findUnique: h.integration },
    llmUsage: { findFirst: async () => null }
  }
}))
vi.mock('../../../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { findFirst: h.findFirst, getForUser: h.getForUser }
}))

const handler = (await import('../../../../../server/api/wellness/[wellnessId].get')).default as any

describe('GET /api/wellness/:date', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    h.getForUser.mockResolvedValue([])
    h.integration.mockResolvedValue(null)
  })

  it('keeps normalized Polar sleep when WHOOP also reports stages', async () => {
    h.findFirst.mockResolvedValue({
      id: 'day',
      date: new Date('2026-03-08'),
      sleepSecs: 27000,
      history: [{ source: 'polar', changes: 'created' }],
      rawJson: { sleep: { score: { stage_summary: { total_light_sleep_time_milli: 18000000 } } } }
    })
    const day = await handler({})
    expect(day.sleepSecs).toBe(27000)
    expect(day.rawJson.sleep).toBeUndefined()
  })
  it('omits a retracted sleep duration', async () => {
    h.findFirst.mockResolvedValue({
      id: 'day',
      date: new Date('2026-03-08'),
      sleepHours: 0,
      sleepSecs: 0
    })
    expect((await handler({})).sleepHours).toBeNull()
  })

  it('returns the sleep of a daily metric', async () => {
    h.findFirst.mockResolvedValue(null)
    h.dailyMetric.mockResolvedValue({ hoursSlept: 6.2 })

    expect((await handler({})).sleepHours).toBe(6.2)
  })

  it('compares readiness out of 10 and out of 100 as percentages', async () => {
    const today = { date: new Date('2026-03-08'), readiness: 80, lastSource: 'manual_edit' }
    h.findFirst.mockResolvedValue({ id: 'w1', ...today })
    h.getForUser.mockResolvedValue([
      { date: new Date('2026-03-07'), readiness: 6, lastSource: 'garmin' },
      today
    ])

    const { readiness, trends } = await handler({})

    expect(readiness).toBe(80)
    expect(trends.readiness).toMatchObject({ value: 80, previous: 60, avg7: 70 })
  })

  it('compares a low readiness that was entered as a percentage', async () => {
    const entered = (date: string, value: number) => ({
      date: new Date(date),
      readiness: value,
      lastSource: 'manual_edit',
      history: [{ source: 'manual_edit', changes: { readiness: { old: null, new: value } } }]
    })
    h.findFirst.mockResolvedValue({ id: 'w1', ...entered('2026-03-08', 8) })
    h.getForUser.mockResolvedValue([entered('2026-03-07', 6)])

    expect((await handler({})).trends.readiness).toMatchObject({ value: 8, previous: 6 })
    expect(h.getForUser.mock.calls[0]![1].select.history).toBe(true)
  })

  it('names the scale that a small stored readiness is read with', async () => {
    h.integration.mockResolvedValue({ settings: { readinessScale: 'HRV4TRAINING' } })
    h.findFirst.mockResolvedValue({ id: 'w1', readiness: 7, lastSource: 'intervals' })

    expect(await handler({})).toMatchObject({
      readinessScale: 'HRV4TRAINING',
      trends: { readiness: { value: 7 } }
    })
  })
})
