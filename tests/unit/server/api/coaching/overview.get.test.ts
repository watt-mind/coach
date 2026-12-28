import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  getAthletesForCoach,
  getPendingRequests,
  getUserTimezone,
  workoutFindMany,
  plannedFindMany,
  getForUsers
} = vi.hoisted(() => ({
  getAthletesForCoach: vi.fn(),
  getPendingRequests: vi.fn(),
  getUserTimezone: vi.fn(),
  workoutFindMany: vi.fn(),
  plannedFindMany: vi.fn(),
  getForUsers: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('prisma', {
  workout: { findMany: workoutFindMany },
  plannedWorkout: { findMany: plannedFindMany }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'coach-1' }))
}))
vi.mock('../../../../../server/utils/repositories/coachingRepository', () => ({
  coachingRepository: {
    getAthletesForCoach,
    getPendingCoachingRequestsForCoach: getPendingRequests
  }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUsers }
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../../server/utils/date')>()
  return {
    ...actual,
    getUserTimezone
  }
})

describe('GET /api/coaching/overview calendar week bounds', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: new Date('2026-06-10T15:00:00.000Z'), toFake: ['Date'] })
    getAthletesForCoach.mockResolvedValue([
      { athlete: { id: 'athlete-1', name: 'Alex', image: null } }
    ])
    getPendingRequests.mockResolvedValue([])
    workoutFindMany.mockResolvedValue([])
    getForUsers.mockResolvedValue([])
  })

  it('reads only the workout and athlete fields shown in the recent feed', async () => {
    getUserTimezone.mockResolvedValue('UTC')
    plannedFindMany.mockResolvedValue([])
    const { default: handler } = await import('../../../../../server/api/coaching/overview.get')
    await handler({ context: {} } as any)
    expect(getForUsers.mock.calls[0]![1].select).toEqual({
      id: true,
      userId: true,
      date: true,
      title: true,
      type: true,
      durationSec: true,
      user: { select: { name: true, image: true } }
    })
  })

  it('shows a session that the athlete skipped as skipped, not as missed', async () => {
    getUserTimezone.mockResolvedValue('UTC')
    const plan = (day: string, completionStatus: string) => ({
      userId: 'athlete-1',
      date: new Date(day),
      completed: false,
      completionStatus
    })
    plannedFindMany.mockResolvedValue([
      plan('2026-06-08', 'SKIPPED'),
      plan('2026-06-09', 'SKIPPED'),
      plan('2026-06-09', 'PENDING')
    ])
    const { default: handler } = await import('../../../../../server/api/coaching/overview.get')
    const { athletes } = await handler({ context: {} } as any)
    expect(plannedFindMany.mock.calls.at(-1)![0].select).toHaveProperty('completionStatus')
    expect(athletes[0]!.compliance.slice(0, 2).map((day) => day.status)).toEqual([
      'skipped',
      'missed'
    ])
  })

  it('matches local workouts and missed days across the date line in the same grid', async () => {
    getUserTimezone.mockResolvedValue('America/New_York')
    getAthletesForCoach.mockResolvedValue([
      { athlete: { id: 'east', timezone: 'Pacific/Kiritimati' } },
      { athlete: { id: 'west', timezone: 'Pacific/Honolulu' } }
    ])
    workoutFindMany.mockResolvedValue([
      { userId: 'east', date: new Date('2026-06-07T10:00Z') },
      { userId: 'west', date: new Date('2026-06-15T09:00Z') }
    ])
    plannedFindMany.mockResolvedValue(
      ['east', 'west'].map((userId) => ({
        userId,
        date: new Date('2026-06-10'),
        completed: false
      }))
    )
    const { default: handler } = await import('../../../../../server/api/coaching/overview.get')
    const { athletes } = await handler({ context: {} } as any)
    expect(athletes[0]!.compliance[0]!.hasWorkout).toBe(true)
    expect(athletes[1]!.compliance[6]!.hasWorkout).toBe(true)
    expect(athletes[0]!.compliance[2]!.status).toBe('missed')
    expect(athletes[1]!.compliance[2]!.status).toBe('planned')
    const { gte, lte } = workoutFindMany.mock.calls[0]![0].where.date
    expect(gte.getTime()).toBeLessThanOrEqual(Date.parse('2026-06-07T10:00Z'))
    expect(lte.getTime()).toBeGreaterThanOrEqual(Date.parse('2026-06-15T09:00Z'))
  })

  it('queries Monday planned workouts using UTC calendar dates for a coach west of UTC', async () => {
    getUserTimezone.mockResolvedValue('America/New_York')
    plannedFindMany.mockResolvedValue([
      {
        id: 'pw-mon',
        userId: 'athlete-1',
        date: new Date('2026-06-08T00:00:00.000Z'),
        type: 'Ride',
        title: 'Monday Endurance',
        completed: true
      }
    ])

    const { default: handler } = await import('../../../../../server/api/coaching/overview.get')
    const response = await handler({ context: {} } as any)

    expect(plannedFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          date: {
            gte: new Date('2026-06-08T00:00:00.000Z'),
            lte: new Date('2026-06-14T23:59:59.999Z')
          }
        })
      })
    )
    expect(response.weekDays[0]).toEqual({
      label: 'Mon',
      date: new Date('2026-06-08T00:00:00.000Z')
    })
    expect(response.athletes[0].compliance[0]).toMatchObject({
      date: new Date('2026-06-08T00:00:00.000Z'),
      status: 'completed',
      hasPlanned: true
    })
  })
})

it('reads each workout date once when filling the entire squad week', async () => {
  vi.useFakeTimers({ now: new Date('2026-06-10T15:00:00.000Z'), toFake: ['Date'] })
  try {
    getUserTimezone.mockResolvedValue('UTC')
    const roster = Array.from({ length: 60 }, (_, i) => ({ athlete: { id: String(i) } }))
    getAthletesForCoach.mockResolvedValue(roster)
    getPendingRequests.mockResolvedValue([])
    plannedFindMany.mockResolvedValue([])
    getForUsers.mockResolvedValue([])
    const date = vi.fn(() => new Date('2026-06-10T12:00Z'))
    workoutFindMany.mockResolvedValue(
      roster.map(({ athlete }) => ({
        userId: athlete.id,
        get date() {
          return date()
        }
      }))
    )
    const { default: handler } = await import('../../../../../server/api/coaching/overview.get')
    const result = await handler({ context: {} } as any)
    expect(result.athletes.every((a) => a.compliance[2]!.workouts.length === 1)).toBe(true)
    expect(date).toHaveBeenCalledTimes(roster.length)
  } finally {
    vi.useRealTimers()
  }
})
