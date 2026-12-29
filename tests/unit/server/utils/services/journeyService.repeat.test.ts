import { beforeEach, describe, expect, it, vi } from 'vitest'

import { journeyTools } from '../../../../../server/utils/ai-tools/journey'
import { refreshStoredFuelingPlans } from '../../../../../server/utils/nutrition/refresh-stored-fueling'

import { journeyService } from '../../../../../server/utils/services/journeyService'

const { rows, workouts, days, timezone } = vi.hoisted(() => ({
  timezone: { value: 'UTC' },
  rows: [] as any[],
  workouts: [] as any[],
  days: [] as any[]
}))

vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, { timestamp, ...where }: any) =>
    (!timestamp || (row.timestamp >= timestamp.gte && row.timestamp <= timestamp.lte)) &&
    Object.entries(where).every(([key, value]) => (row[key] ?? null) === value)
  const client: any = {
    $executeRaw: vi.fn(),
    athleteJourneyEvent: {
      findFirst: vi.fn(async ({ where }) => rows.find((row) => matches(row, where)) || null),
      create: vi.fn(async ({ data }) => {
        const row = { id: `e${rows.length + 1}`, ...data }
        rows.push(row)
        return row
      })
    },
    nutrition: { findMany: vi.fn(async () => days) },
    workout: { findMany: vi.fn(async () => workouts) }
  }
  // Transactions run one at a time, like callers of the same advisory lock
  let queue: Promise<unknown> = Promise.resolve()
  client.$transaction = vi.fn((run: any) => {
    const result = queue.then(() => run(client))
    queue = result.catch(() => {})
    return result
  })
  return { prisma: client }
})
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<object>()),
  getUserTimezone: vi.fn(async () => timezone.value)
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    getMetabolicStateForDate: vi.fn(async () => ({ startingGlycogen: 60, startingFluid: 0 })),
    getDailyTimeline: vi.fn(async () => ({ points: [] }))
  }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))

const record = (extra: Record<string, unknown> = {}) =>
  journeyTools('user-1', 'UTC', { aiRequireToolApproval: false } as any).record_wellness_event
    .execute!(
    { event_type: 'SYMPTOM', category: 'CRAMPING', severity: 6, ...extra } as any,
    {} as any
  ) as Promise<any>

describe('record_wellness_event repeats', () => {
  beforeEach(() => {
    rows.length = 0
    workouts.length = 0
    days.length = 0
  })

  it('keeps deliberate repeats and identifies a retry by its creation id', async () => {
    const input = {
      userId: 'user-1',
      eventType: 'SYMPTOM',
      category: 'CRAMPING',
      severity: 6,
      timestamp: new Date(),
      creationId: 'one'
    } as const
    await journeyService.recordEvent(input)
    await journeyService.recordEvent({ ...input, creationId: 'two' })
    await journeyService.recordEvent(input)
    expect(rows.map((row) => row.id)).toEqual(['one', 'two'])
  })
  it('stores an identical event once', async () => {
    const [first, second] = await Promise.all([record(), record()])

    expect(rows).toHaveLength(1)
    expect(second.event.id).toBe(first.event.id)
  })

  it('keeps events that differ in content or time', async () => {
    await record({ timestamp: '2026-07-20T08:00:00Z' })
    await record({ timestamp: '2026-07-20T08:05:00Z' })
    await record({ timestamp: '2026-07-20T08:00:00Z', severity: 7 })

    expect(rows).toHaveLength(3)
  })
})

describe('stored fueling plans after a severe symptom', () => {
  beforeEach(() => {
    rows.length = 0
    vi.mocked(refreshStoredFuelingPlans).mockClear()
  })

  it('refreshes the day of the symptom and the next one', async () => {
    await record({ category: 'GI_DISTRESS', severity: 8, timestamp: '2026-07-20T20:00:00Z' })

    expect(vi.mocked(refreshStoredFuelingPlans).mock.calls.map((call) => call[1])).toEqual([
      [new Date('2026-07-20T00:00:00Z'), new Date('2026-07-21T00:00:00Z')]
    ])
  })

  it.each([
    ['mild', 'GI_DISTRESS', 6],
    ['unrelated', 'CRAMPING', 9]
  ])('leaves them alone after a %s symptom', async (_, category, severity) => {
    await record({ category, severity })

    expect(refreshStoredFuelingPlans).not.toHaveBeenCalled()
  })
})

describe('GI distress analysis', () => {
  beforeEach(() => {
    rows.length = 0
    days.length = 0
    workouts.length = 0
    workouts.push({ id: 'w1', date: new Date('2026-07-20T10:00:00Z'), durationSec: 7200 })
  })

  const analyze = async (carbs?: number) => {
    days.push({
      date: new Date('2026-07-20T00:00:00Z'),
      // A planned amount is not an eaten one
      fuelingPlan: { windows: [{ type: 'INTRA_WORKOUT', targetCarbs: 120 }] },
      snacks: carbs ? [{ carbs, logged_at: '2026-07-20T11:00:00Z' }] : []
    })
    const result = await record({ category: 'GI_DISTRESS', timestamp: '2026-07-20T12:15:00Z' })
    return JSON.stringify(result)
  }

  it('says that intake is unknown when nothing was logged', async () => {
    await expect(analyze()).resolves.toContain('No carbohydrate intake was logged')
  })

  it('works out the rate from what was logged', async () => {
    await expect(analyze(220)).resolves.toContain('about 110g/hr')
  })

  it('does not flag a moderate rate', async () => {
    await expect(analyze(120)).resolves.toContain('No obvious metabolic red flags')
  })
})

describe('metabolic snapshot day', () => {
  it("takes the athlete's day for an evening symptom west of UTC", async () => {
    const { metabolicService } =
      await import('../../../../../server/utils/services/metabolicService')
    timezone.value = 'America/Los_Angeles'

    await record({ timestamp: '2026-07-02T03:30:00Z' })

    expect(metabolicService.getMetabolicStateForDate).toHaveBeenLastCalledWith(
      'user-1',
      new Date('2026-07-01T00:00:00Z')
    )
    timezone.value = 'UTC'
  })
})
