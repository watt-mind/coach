import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  timezone: 'UTC',
  findMany: vi.fn(),
  deleteMany: vi.fn(),
  findIntegration: vi.fn(),
  fetchRemote: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('createError', (options: any) => Object.assign(new Error(options.message), options))

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn().mockResolvedValue({ user: { id: 'user-1' } })
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ timezone: mocks.timezone })) },
    integration: { findUnique: mocks.findIntegration },
    plannedWorkout: { findMany: mocks.findMany, deleteMany: mocks.deleteMany }
  }
}))
vi.mock('../../../../../../server/utils/intervals', () => ({
  deleteIntervalsPlannedWorkout: vi.fn(),
  fetchIntervalsPlannedWorkouts: mocks.fetchRemote
}))

const past = async () =>
  (await import('../../../../../../server/api/plans/workouts/past.delete')).default
const future = async () =>
  (await import('../../../../../../server/api/plans/workouts/future.delete')).default

describe('clear schedule endpoints', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    mocks.findMany.mockReset().mockResolvedValue([{ id: 'w1', externalId: null }])
    mocks.deleteMany.mockReset().mockResolvedValue({ count: 1 })
    mocks.findIntegration.mockReset().mockResolvedValue(null)
    mocks.fetchRemote.mockReset().mockResolvedValue([])
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('keeps today when clearing the past in a western evening', async () => {
    mocks.timezone = 'America/Los_Angeles'
    vi.setSystemTime(new Date('2026-06-11T03:00:00Z')) // 10 June, 20:00 local

    const result: any = await (await past())({} as any)

    expect(mocks.findMany.mock.calls[0]![0].where.date).toEqual({
      lt: new Date('2026-06-10T00:00:00Z')
    })
    expect(result.count).toBe(1)
  })

  it('keeps today when clearing the future in an eastern morning', async () => {
    mocks.timezone = 'Australia/Sydney'
    vi.setSystemTime(new Date('2026-06-10T21:00:00Z')) // 11 June, 07:00 local
    mocks.findIntegration.mockResolvedValue({ id: 'int-1' })

    const result: any = await (await future())({} as any)

    const today = new Date('2026-06-11T00:00:00Z')
    expect(mocks.findMany.mock.calls[0]![0].where.date).toEqual({ gt: today })
    expect(mocks.deleteMany.mock.calls[0]![0].where.date).toEqual({ gt: today })
    expect(mocks.fetchRemote.mock.calls[0]![1]).toEqual(new Date('2026-06-12T00:00:00Z'))
    expect(result.count).toBe(1)
  })
})
