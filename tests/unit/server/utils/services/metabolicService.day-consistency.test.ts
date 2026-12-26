import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { prisma } from '../../../../../server/utils/db'
import { getUserTimezone } from '../../../../../server/utils/date'
import { plannedWorkoutRepository } from '../../../../../server/utils/repositories/plannedWorkoutRepository'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn(async () => ({ weight: 70, ftp: 250 })) },
    plannedWorkout: { findMany: vi.fn(async () => []) },
    workout: { findMany: vi.fn(async () => []) },
    athleteJourneyEvent: { findMany: vi.fn() }
  }
}))
vi.mock('../../../../../server/utils/services/bodyMetricResolver', () => ({
  bodyMetricResolver: { resolveEffectiveWeight: vi.fn(async () => ({ value: 70 })) }
}))
vi.mock('../../../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: { getByDate: vi.fn(async () => null) }
}))
vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { getForUser: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: { list: vi.fn(async () => []) }
}))
vi.mock('../../../../../server/utils/notifications', () => ({
  insertUserNotification: vi.fn(),
  pushUserNotification: vi.fn()
}))
vi.mock('../../../../../server/utils/nutrition/settings', () => ({
  getUserNutritionSettings: vi.fn(async () => ({ bmr: 1600, currentCarbMax: 60 }))
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const DAY = new Date('2026-07-21T00:00:00Z')

const planned = (id: string, startTime: string | null, extra: object = {}) => ({
  id,
  title: id,
  type: 'Ride',
  date: DAY,
  startTime,
  durationSec: 5400,
  workIntensity: 0.75,
  completed: false,
  ...extra
})

type SymptomQuery = {
  where: {
    timestamp: { gte: Date; lte: Date }
    severity: { gte: number }
    category: { in: string[] }
  }
}

/** Behaves like the database: only the events the query asks for, the latest first. */
function storeSymptoms(...events: { category: string; severity: number; timestamp: Date }[]) {
  vi.mocked(prisma.athleteJourneyEvent.findMany).mockImplementation((async ({
    where
  }: SymptomQuery) =>
    events
      .filter(
        (e) =>
          e.timestamp >= where.timestamp.gte &&
          e.timestamp <= where.timestamp.lte &&
          e.severity >= where.severity.gte &&
          where.category.in.includes(e.category)
      )
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())) as any)
}

function storePlanned(...workouts: ReturnType<typeof planned>[]) {
  vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
    workouts.filter((w) => w.date >= where.date.gte && w.date <= where.date.lte)) as any)
  vi.mocked(plannedWorkoutRepository.list).mockImplementation((async (
    _userId: string,
    options: { startDate: Date; endDate: Date }
  ) => workouts.filter((w) => w.date >= options.startDate && w.date <= options.endDate)) as any)
}

async function planFor(date: Date) {
  const { plan } = await metabolicService.calculateFuelingPlanForDate('user-1', date, {
    persist: false
  })
  return plan as any
}

describe('day plan and simulation agree (CW-1290)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-07-21T00:01:00Z') })
    vi.mocked(getUserTimezone).mockResolvedValue('UTC')
    storeSymptoms()
    storePlanned()
  })
  afterEach(() => vi.useRealTimers())

  it('simulates the meals of the plan, and no others', async () => {
    storePlanned(planned('ride', '10:00'))
    const plan = await planFor(DAY)

    const { points } = await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())
    const eaten = points
      .filter((p: any) => p.eventType && p.eventCarbs !== undefined)
      .flatMap((p: any) => String(p.event).split(' + '))
      .filter((name: string) => name.startsWith('Planned '))

    const windows = plan.windows.filter((w: any) => w.targetCarbs > 0)
    expect(windows.length).toBeGreaterThan(3)
    expect(eaten.sort()).toEqual(windows.map((w: any) => `Planned ${w.type}`).sort())
  })

  it.each([
    ['America/Los_Angeles', '2026-07-21T17:00:00.000Z'],
    ['Asia/Tokyo', '2026-07-21T01:00:00.000Z']
  ])('places a session without a time at 10:00 in %s, in both', async (timezone, start) => {
    vi.mocked(getUserTimezone).mockResolvedValue(timezone)
    vi.setSystemTime(new Date('2026-07-20T12:00:00Z'))
    storePlanned(planned('ride', null))

    const plan = await planFor(DAY)
    const { points } = await metabolicService.getDailyTimeline('user-1', DAY, 60, 0, new Date())

    expect(plan.windows.find((w: any) => w.type === 'INTRA_WORKOUT').startTime).toBe(start)
    expect(points.find((p: any) => p.eventType === 'workout').timestamp).toBe(Date.parse(start))
  })

  describe('a severe symptom', () => {
    const gutTrouble = {
      category: 'GI_DISTRESS',
      severity: 8,
      timestamp: new Date('2026-07-20T18:00:00Z')
    }
    const rescued = (plan: any) =>
      plan.windows
        .filter((w: any) => w.description.includes('RESCUE PROTOCOL'))
        .map((w: any) => w.windowKey)

    it('changes only the sessions fueled within its 24 hours', async () => {
      vi.setSystemTime(new Date('2026-07-21T08:00:00Z'))
      storeSymptoms(gutTrouble)
      storePlanned(planned('noon', '12:00'), planned('night', '21:00'))

      expect(rescued(await planFor(DAY))).toEqual(['PRE_WORKOUT#1', 'POST_WORKOUT#1'])
    })

    it('does not reach the day after, nor today once it is over', async () => {
      storeSymptoms(gutTrouble)
      storePlanned(
        planned('noon', '12:00'),
        planned('next', '12:00', { date: new Date('2026-07-22T00:00:00Z') })
      )

      vi.setSystemTime(new Date('2026-07-21T08:00:00Z'))
      expect((await planFor(new Date('2026-07-22T00:00:00Z'))).dailyTotals.isRescueProtocol).toBe(
        false
      )
      vi.setSystemTime(new Date('2026-07-21T18:30:00Z'))
      expect(rescued(await planFor(DAY))).toEqual([])
    })

    it('is not hidden by a later symptom that has nothing to do with fueling', async () => {
      vi.setSystemTime(new Date('2026-07-21T08:00:00Z'))
      storeSymptoms(gutTrouble, {
        category: 'SLEEP',
        severity: 9,
        timestamp: new Date('2026-07-21T06:00:00Z')
      })
      storePlanned(planned('noon', '12:00'))

      expect(rescued(await planFor(DAY))).toHaveLength(2)
    })
  })
})
