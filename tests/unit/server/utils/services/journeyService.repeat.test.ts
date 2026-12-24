import { beforeEach, describe, expect, it, vi } from 'vitest'

import { journeyTools } from '../../../../../server/utils/ai-tools/journey'

const { rows } = vi.hoisted(() => ({ rows: [] as any[] }))

vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, { timestamp, ...where }: any) =>
    row.timestamp >= timestamp.gte &&
    row.timestamp <= timestamp.lte &&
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
    nutrition: { findFirst: vi.fn(async () => null) },
    workout: { findMany: vi.fn(async () => []) }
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
  getUserTimezone: vi.fn(async () => 'UTC')
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    getMetabolicStateForDate: vi.fn(async () => ({ startingGlycogen: 60, startingFluid: 0 })),
    getDailyTimeline: vi.fn(async () => ({ points: [] }))
  }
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
