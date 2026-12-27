import { describe, expect, it, vi } from 'vitest'

const getForUser = vi.hoisted(() => vi.fn())
const query = vi.hoisted(() => ({ days: '3' }))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  defineEventHandler: (fn: any) => fn,
  getQuery: () => query
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { email: 'athlete@example.com' } }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async () => ({ id: 'user-1', timezone: 'America/Los_Angeles' }))
    }
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser }
}))

describe('GET /api/scores/workout-trends', () => {
  it('leaves the missing scores of a workout empty', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-10T20:00:00Z'))
    getForUser.mockResolvedValue([
      { id: 'w1', date: new Date('2026-06-09T18:00:00Z'), overallScore: null },
      { id: 'w2', date: new Date('2026-06-10T18:00:00Z'), overallScore: 9 }
    ])
    const handler = (await import('../../../../../server/api/scores/workout-trends.get'))
      .default as any

    const result = await handler({})
    vi.useRealTimers()

    expect(result.workouts.map((w: any) => w.overallScore ?? null)).toEqual([null, null, 9])
  })

  it("groups by the athlete's local date and returns every workout of a day", async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-10T20:00:00Z'))
    getForUser.mockResolvedValue([
      // Both on the evening of 9 June in Los Angeles, the second already 10 June in UTC
      { id: 'w1', date: new Date('2026-06-09T23:00:00Z'), overallScore: 6 },
      { id: 'w2', date: new Date('2026-06-10T02:00:00Z'), overallScore: 8 }
    ])
    const handler = (await import('../../../../../server/api/scores/workout-trends.get'))
      .default as any

    const result = await handler({})
    vi.useRealTimers()

    expect(result.workouts.map((w: any) => w.id ?? w.date.toISOString())).toEqual([
      '2026-06-08T19:00:00.000Z',
      'w1',
      'w2',
      '2026-06-10T19:00:00.000Z'
    ])
    expect(getForUser).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ startDate: new Date('2026-06-08T07:00:00.000Z') })
    )
  })

  it('reaches back to the first workout for all time (CW-1423)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-10T20:00:00Z'))
    query.days = 'all'
    getForUser.mockReset()
    const old = { id: 'w1', date: new Date('2014-06-10T18:00:00Z'), overallScore: 4 }
    getForUser.mockResolvedValue([old])
    const handler = (await import('../../../../../server/api/scores/workout-trends.get'))
      .default as any

    const result = await handler({})
    vi.useRealTimers()
    query.days = '3'

    expect(getForUser.mock.calls[1]![1].startDate).toEqual(new Date('2014-06-10T07:00:00.000Z'))
    expect(result.summary.total).toBe(1)
  })

  it('does not fill the decades after a badly dated import (CW-1423)', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-06-10T20:00:00Z'))
    query.days = 'all'
    getForUser.mockReset()
    getForUser.mockResolvedValue(
      ['1970-01-02', '2026-06-01', '2026-06-05'].map((day) => ({
        id: day,
        date: new Date(`${day}T18:00:00Z`)
      }))
    )
    const handler = (await import('../../../../../server/api/scores/workout-trends.get'))
      .default as any

    const all = await handler({})
    getForUser.mockResolvedValue([{ id: 'only', date: new Date('1970-01-02T18:00:00Z') }])
    const only = await handler({})
    vi.useRealTimers()
    query.days = '3'

    // The old one, and every day from June 1 to 10
    expect(all.workouts).toHaveLength(11)
    expect(all.workouts.filter((w: any) => !w.isGhost).map((w: any) => w.id)).toEqual([
      '1970-01-02',
      '2026-06-01',
      '2026-06-05'
    ])
    expect(only.workouts.map((w: any) => w.isGhost)).toEqual([false, true])
  })
})

it('treats the Performance all-time selection as full history with bounded gaps', async () => {
  query.days = '3650'
  getForUser
    .mockReset()
    .mockResolvedValueOnce([{ date: new Date('2000-01-01') }])
    .mockResolvedValueOnce([{ id: 'old', date: new Date('2000-01-01'), overallScore: 8 }])
  const handler = (await import('../../../../../server/api/scores/workout-trends.get')).default
  const result = await handler({} as any)
  expect(result.workouts[0]).toMatchObject({ id: 'old', overallScore: 8 })
  expect(result.workouts.length).toBeLessThan(10)
})
