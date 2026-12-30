import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  adaptStructuredWorkout,
  createZoneProfileSnapshot
} from '../../../../../shared/structured-workout-contract'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'template')

// Stands in for the database: plans, a user row lock, and rollback of failed transactions.
const db = vi.hoisted(() => {
  const state = {
    plans: [] as any[],
    created: [] as any[],
    lock: Promise.resolve(),
    failCreate: false
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 1))
  const client = {
    trainingPlan: {
      findFirst: vi.fn(),
      findMany: async ({ where }: any) => {
        await tick()
        const statuses = where.status.in ?? [where.status]
        return state.plans.filter((p) => statuses.includes(p.status)).map((p) => ({ ...p }))
      },
      findUnique: async ({ where }: any) => state.plans.find((p) => p.id === where.id) ?? null,
      create: async ({ data }: any) => {
        await tick()
        if (state.failCreate) throw new Error('clone failed')
        state.created.push(data)
        const plan = {
          id: data.id ?? `plan-${state.plans.length}`,
          userId: data.userId,
          status: data.status,
          isTemplate: false
        }
        state.plans.push(plan)
        return plan
      },
      updateMany: async ({ where, data }: any) => {
        await tick()
        for (const p of state.plans) {
          if (p.status === where.status && p.id !== where.id.not) Object.assign(p, data)
        }
      }
    },
    user: { findUnique: async () => ({ defaultWorkoutStartTime: '06:00' }) },
    event: { findMany: async () => [] },
    trainingWeek: { findMany: async () => [] },
    weeklyTrainingPlan: { findMany: async () => [], updateMany: vi.fn() },
    trainingAvailability: { findMany: vi.fn(async (): Promise<any[]> => []) },
    plannedWorkout: {
      updateMany: vi.fn(),
      count: async () => 0,
      findMany: vi.fn(async (): Promise<any[]> => [])
    }
  }
  const prisma = {
    ...client,
    $transaction: async (run: any) => {
      let release = () => {}
      const $queryRaw = async () => {
        const previous = state.lock
        state.lock = new Promise((resolve) => (release = resolve))
        await previous
      }
      const before = structuredClone(state.plans)
      try {
        return await run({ ...client, $queryRaw })
      } catch (error) {
        state.plans = before
        throw error
      } finally {
        release()
      }
    }
  }
  return { state, prisma }
})

vi.mock('../../../../../server/utils/db', () => ({ prisma: db.prisma }))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: vi.fn(async () => ({ ftp: 200 })) }
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
const refreshFueling = vi.hoisted(() => vi.fn(async (..._args: any[]) => {}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', async (original) => ({
  ...(await original<any>()),
  refreshStoredFuelingPlans: refreshFueling
}))
vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

const activate = (await import('../../../../../server/api/plans/[id]/activate.post')).default as any
const event = { body: { startDate: '2026-01-05' } }

const structuredWorkout = {
  steps: [
    { type: 'Active', durationSeconds: 3600, power: { value: 0.7, units: '%' }, name: 'Steady' }
  ]
}

function template(workouts: any[], week: object = {}, plan: object = {}) {
  db.prisma.trainingPlan.findFirst.mockResolvedValue({
    id: 'template',
    isTemplate: true,
    status: 'ACTIVE',
    name: 'Base',
    blocks: [{ order: 1, durationWeeks: 1, weeks: [{ weekNumber: 1, workouts, ...week }] }],
    ...plan
  })
}

const activePlans = () => db.state.plans.filter((p) => p.status === 'ACTIVE').map((p) => p.id)

describe('activating a template', () => {
  beforeAll(() => {
    vi.useFakeTimers({ now: new Date('2026-01-02T12:00:00Z'), toFake: ['Date'] })
  })
  afterAll(() => {
    vi.useRealTimers()
  })

  beforeEach(() => {
    Object.assign(db.state, {
      plans: [{ id: 'current', status: 'ACTIVE', isTemplate: false }],
      created: [],
      lock: Promise.resolve(),
      failCreate: false
    })
    template([{ dayIndex: 0, title: 'Ride', type: 'Ride' }])
  })

  it('keeps plan notes and difficulty when starting a personal template', async () => {
    const details = { coachNotes: 'Build\n& hold', athleteNotes: 'Easy 🚴', difficulty: 8 }
    template([{ dayIndex: 0, title: 'Ride', type: 'Ride' }], {}, { userId: 'user-1', ...details })
    await activate(event)
    expect(db.state.created[0]).toMatchObject(details)
  })

  it('keeps the current plan when the template has no workouts', async () => {
    template([])

    await expect(activate(event)).rejects.toMatchObject({ statusCode: 422 })

    expect(activePlans()).toEqual(['current'])
  })

  it('keeps the current plan when the template cannot be copied', async () => {
    db.state.failCreate = true
    await expect(activate(event)).rejects.toThrow('clone failed')
    expect(activePlans()).toEqual(['current'])
  })

  it('leaves one active plan after two simultaneous requests', async () => {
    await Promise.all([activate(event), activate(event)])
    expect(db.state.plans).toHaveLength(3)
    expect(activePlans()).toHaveLength(1)
  })

  describe('a repeated request', () => {
    const activationId = '3b241101-e2bb-4255-8caf-4136c566a962'
    const withId = { body: { ...event.body, activationId } }

    it('finds the plan of the first one, also when both run at once', async () => {
      const results = await Promise.all([activate(withId), activate(withId)])
      results.push(await activate(withId))
      expect(results).toEqual(Array(3).fill({ success: true, planId: activationId }))
      expect(db.state.created).toHaveLength(1)
      expect(activePlans()).toEqual([activationId])
    })

    it('refreshes the days that the first one cleared', async () => {
      const saturday = new Date('2026-01-10T00:00:00Z')
      const findMany = vi.fn(async () => [{ date: saturday }])
      Object.assign(db.prisma, { nutrition: { findMany } })
      await activate(withId)
      expect(refreshFueling.mock.lastCall![1]).not.toContainEqual(saturday)

      await activate(withId)

      expect(refreshFueling.mock.lastCall![1]).toContainEqual(saturday)
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { userId: 'user-1', date: { gte: new Date('2026-01-05T00:00:00Z') } }
        })
      )
    })

    it.each(['ARCHIVED', 'ABANDONED'])(
      'reports no success for a plan that is %s by now',
      async (status) => {
        db.state.plans.push({ id: activationId, userId: 'user-1', status, isTemplate: false })
        await expect(activate(withId)).rejects.toMatchObject({ statusCode: 409 })
        expect(db.state.created).toEqual([])
      }
    )

    it('starts the template again with another id', async () => {
      await activate(withId)
      const other = '9b2f1c1e-7c57-4a0c-9d0b-0f6f0f6a1d11'
      expect(await activate({ body: { ...event.body, activationId: other } })).toMatchObject({
        planId: other
      })
      expect(db.state.created).toHaveLength(2)
    })

    it('refuses an id of another athlete, and one that is no UUID', async () => {
      db.state.plans.push({ id: activationId, userId: 'user-2', status: 'ACTIVE' })
      await expect(activate(withId)).rejects.toMatchObject({ statusCode: 409 })
      await expect(activate({ body: { activationId: 'x' } })).rejects.toMatchObject({
        statusCode: 400
      })
      expect(db.state.created).toEqual([])
    })
  })

  it.each([
    ['chosen for the template', ['Run', 'Gym'], ['Run', 'Gym']],
    ['of its sessions when it names none', null, ['Run']]
  ])('gives the plan the sports %s', async (_name, activityTypes, expected) => {
    template(
      [
        { dayIndex: 0, title: 'Run', type: 'Run' },
        { dayIndex: 1, title: 'Holiday', type: 'Ride', category: 'Note' }
      ],
      {},
      { activityTypes }
    )
    await activate(event)
    expect(db.state.created[0].activityTypes).toEqual(expected)
  })

  it('plans around a session that is still being adjusted', async () => {
    template([{ dayIndex: 0, title: 'Ride', type: 'Ride', durationSec: 3600 }])
    const startTime = async () => {
      db.state.created.length = 0
      await activate(event)
      const [workout] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
      return workout.startTime
    }
    expect(await startTime()).toBe('06:00')
    db.prisma.plannedWorkout.findMany.mockImplementation((async ({ where }: any) =>
      where.OR?.some((condition: any) => condition.structureGenerationRuns)
        ? [
            {
              date: new Date('2026-01-05T00:00:00Z'),
              startTime: '06:00',
              durationSec: 3600,
              type: 'Ride',
              category: 'WORKOUT'
            }
          ]
        : []) as any)
    expect(await startTime()).not.toBe('06:00')
    db.prisma.plannedWorkout.findMany.mockImplementation(async () => [])
  })

  it('keeps the fueling strategy of a session', async () => {
    template([{ dayIndex: 0, title: 'Ride', type: 'Ride', fuelingStrategy: 'TRAIN_LOW' }])
    await activate(event)
    const [workout] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(workout.fuelingStrategy).toBe('TRAIN_LOW')
  })

  describe('a template of the coach who acts as the athlete', () => {
    const session = (user: object) => ({ ...event, context: { session: { user } } })
    const acting = { id: 'user-1', originalUserId: 'coach', isCoaching: true }
    const ownedByCoach = (extra: object = {}) => {
      template([{ dayIndex: 0, title: 'Ride', type: 'Ride' }])
      const load = db.prisma.trainingPlan.findFirst.getMockImplementation()!
      db.prisma.trainingPlan.findFirst.mockImplementation(async (args: any) =>
        args.where.userId === 'coach'
          ? {
              ...(await load(args)),
              goalId: 'goal-of-coach',
              targetDate: new Date('2025-01-01'),
              ...extra
            }
          : null
      )
    }

    it('starts for the athlete, without the goal of the coach', async () => {
      ownedByCoach()
      await activate(session(acting))
      expect(db.state.created).toHaveLength(1)
      expect(db.state.created[0].userId).not.toBe('coach')
      expect(db.state.created[0].goalId).toBeNull()
      expect(db.state.created[0].targetDate).toBeNull()
      const [workout] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
      expect(workout.syncStatus).toBe('LOCAL_ONLY')
    })

    it('stays closed to others, and so do the own plans of the coach', async () => {
      ownedByCoach()
      await expect(activate(session({ id: 'user-1' }))).rejects.toMatchObject({ statusCode: 404 })
      ownedByCoach({ isTemplate: false, status: 'DRAFT' })
      await expect(activate(session(acting))).rejects.toMatchObject({ statusCode: 404 })
      expect(db.state.created).toEqual([])
    })
  })

  it.each([
    ['coach', 200],
    ['coach', 280],
    ['user-1', 280]
  ] as const)('keeps the manual load from %s at FTP %i', async (owner, ftp) => {
    const { sportSettingsRepository } =
      await import('../../../../../server/utils/repositories/sportSettingsRepository')
    await vi.mocked(sportSettingsRepository.getForActivityType).withImplementation(
      async (id) => ({ ftp: id === 'coach' ? 250 : ftp }) as any,
      async () => {
        template(
          [
            {
              title: 'Steady',
              dayIndex: 0,
              type: 'Ride',
              durationSec: 3600,
              tss: 85,
              workIntensity: 0.8,
              structuredWorkout: {
                steps: [
                  { type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }
                ]
              }
            }
          ],
          {},
          { userId: owner }
        )
        await activate(event)
        const [saved] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
        expect(saved.tss).toBe(85)
      }
    )
  })

  it.each([
    ['Ride', { power: { value: 200, units: 'w' } }, 64, 0.8],
    ['Run', { heartRate: { value: 150, units: 'bpm' } }, 78, 0.88],
    ['Run', { pace: { value: 1000 / 300, units: 'm/s' } }, 69, 0.83]
  ] as const)(
    'keeps the original rating without thresholds for %s %j',
    async (type, target, tss, workIntensity) => {
      const { sportSettingsRepository } =
        await import('../../../../../server/utils/repositories/sportSettingsRepository')
      await vi.mocked(sportSettingsRepository.getForActivityType).withImplementation(
        async () => null as any,
        async () => {
          template([
            {
              title: 'Steady',
              dayIndex: 0,
              type,
              durationSec: 3600,
              tss,
              workIntensity,
              structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 3600, ...target }] }
            }
          ])
          await activate(event)
          const [saved] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
          expect(saved).toMatchObject({ tss, workIntensity })
        }
      )
    }
  )

  it('derives missing intensity from the original TSS when the athlete has no threshold', async () => {
    const { sportSettingsRepository } =
      await import('../../../../../server/utils/repositories/sportSettingsRepository')
    await vi.mocked(sportSettingsRepository.getForActivityType).withImplementation(
      async () => null as any,
      async () => {
        const { adaptStructuredWorkout, createZoneProfileSnapshot } =
          await import('../../../../../shared/structured-workout-contract')
        const source = adaptStructuredWorkout(
          { steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }] },
          { source: 'TEMPLATE', zoneProfileSnapshot: createZoneProfileSnapshot({ ftp: 250 }) }
        )
        template([
          {
            dayIndex: 0,
            title: 'Steady',
            type: 'Ride',
            tss: 64,
            workIntensity: null,
            durationSec: 3600,
            structuredWorkout: source
          }
        ])
        await activate(event)
        const [saved] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
        expect(saved).toMatchObject({ tss: 64, workIntensity: 0.8 })
      }
    )
  })

  it('uses the athlete’s FTP for the estimated load of an imported template', async () => {
    const ride = {
      dayIndex: 0,
      title: 'Steady',
      type: 'Ride',
      durationSec: 3600,
      tss: 64,
      workIntensity: 0.8,
      structuredWorkout: {
        steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }]
      }
    }
    template([ride])
    await activate(event)

    const [saved] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(saved).toMatchObject({ tss: 100, workIntensity: 1 })
  })

  it('copies the load of each workout', async () => {
    const load = { durationSec: 3600, distanceMeters: 30000, tss: 85 }
    template([
      { dayIndex: 0, title: 'Structured', type: 'Ride', ...load, structuredWorkout },
      { dayIndex: 1, title: 'Without TSS', type: 'Ride', ...load, tss: null, structuredWorkout },
      { dayIndex: 2, title: 'Note only', type: 'Ride', ...load, workIntensity: 0.7 }
    ])

    await activate(event)

    const [structured, estimated, plain] =
      db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(structured).toMatchObject(load)
    expect(estimated.tss).toBeCloseTo(49, 0)
    expect(plain).toMatchObject({ ...load, workIntensity: 0.7 })
  })

  it('keeps a load of zero that was entered by hand', async () => {
    const marked = { ...structuredWorkout, isLoadHandSet: true }
    template([
      { dayIndex: 0, title: 'Zero', type: 'Ride', tss: 0, structuredWorkout: marked },
      { dayIndex: 1, title: 'No load', type: 'Ride', tss: 0, structuredWorkout }
    ])

    await activate(event)

    const [zero, none] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(zero.tss).toBe(0)
    expect(zero.structuredWorkout.isLoadHandSet).toBe(true)
    expect(none.structuredWorkout).not.toHaveProperty('isLoadHandSet')
    expect(none.tss).toBeGreaterThan(0)
  })

  it.each([
    ['their load', { durationSec: 5400, tss: 80 }, { volumeTargetMinutes: 90, tssTarget: 80 }],
    ['the usual volume', {}, { volumeTargetMinutes: 450, tssTarget: 375 }]
  ])(
    'gives a week without targets %s when it has workouts, so it is no week off (CW-1381)',
    async (_name, load, targets) => {
      const empty = { volumeTargetMinutes: 0, tssTarget: 0 }
      template([{ dayIndex: 0, title: 'Ride', type: 'Ride', ...load }], empty)
      await activate(event)
      expect(db.state.created[0].blocks.create[0].weeks.create[0]).toMatchObject(targets)
    }
  )

  it('keeps a week off that has only rest days and notes (CW-1381)', async () => {
    const off = { volumeTargetMinutes: 0, tssTarget: 0 }
    template(
      [
        { dayIndex: 0, title: 'Rest', type: 'Rest' },
        { dayIndex: 1, title: 'Holiday', type: 'Note' },
        { dayIndex: 2, title: 'Travel', type: 'Ride', category: 'Note' }
      ],
      off
    )
    await activate(event)
    expect(db.state.created[0].blocks.create[0].weeks.create[0]).toMatchObject(off)
  })

  it('goes around a booked default time even without availability slots', async () => {
    db.prisma.plannedWorkout.findMany.mockResolvedValueOnce([
      { date: new Date('2026-01-05T00:00:00Z'), startTime: '06:00', durationSec: 3600 }
    ])
    template([{ dayIndex: 0, title: 'Ride', type: 'Ride', durationSec: 3600 }])
    await activate(event)
    const [workout] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(workout.startTime).toBe('07:00')
  })

  it('books a session at its own time for as long as it takes this athlete', async () => {
    const { sportSettingsRepository } =
      await import('../../../../../server/utils/repositories/sportSettingsRepository')
    db.prisma.plannedWorkout.findMany.mockResolvedValueOnce([])
    await vi.mocked(sportSettingsRepository.getForActivityType).withImplementation(
      async () => ({ thresholdPace: 3 }) as any,
      async () => {
        // 50 minutes at the threshold pace of 4 m/s that the template was made with
        const pace = {
          metric: 'pace',
          kind: 'relative',
          relativeToThreshold: { min: 0.8, max: 0.8 },
          rangeMps: { min: 3.2, max: 3.2 }
        }
        const structuredWorkout = adaptStructuredWorkout(
          { steps: [{ type: 'Active', distance: 9600, prescribedBy: 'distance', pace }] },
          {
            source: 'TEMPLATE',
            zoneProfileSnapshot: createZoneProfileSnapshot({ thresholdPace: 4 })
          }
        )
        const run = { dayIndex: 0, title: 'Run', type: 'Run', durationSec: 3000 }
        template([
          { ...run, startTime: '05:10', structuredWorkout },
          { dayIndex: 0, title: 'Core', type: 'Ride', durationSec: 1800 }
        ])
        await activate(event)
      }
    )
    const [run, core] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(run).toMatchObject({ startTime: '05:10', durationSec: 4000 })
    expect(core.startTime >= '06:17').toBe(true)
  })

  it("starts workouts around the athlete's own ones (CW-1381)", async () => {
    // 5 January 2026 is a Monday.
    db.prisma.trainingAvailability.findMany.mockResolvedValueOnce([
      { dayOfWeek: 1, slots: [{ startTime: '06:00', duration: 120 }] }
    ])
    db.prisma.plannedWorkout.findMany.mockResolvedValueOnce([
      { date: new Date('2026-01-05T00:00:00Z'), startTime: '06:00', durationSec: 3600 }
    ])
    template([{ dayIndex: 0, title: 'Ride', type: 'Ride', durationSec: 3600 }])
    await activate(event)
    const [workout] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(workout.startTime).toBe('07:00')
  })

  it("marks the workouts as the plan's own, so they leave the calendar with the plan", async () => {
    template([{ dayIndex: 0, title: 'Ride', type: 'Ride', managedBy: 'USER' }])

    await activate(event)

    const [workout] = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(workout.managedBy).toBe('COACH_WATTS')
  })

  it("starts workouts at the template's time, else at the athlete's default", async () => {
    template([
      { dayIndex: 0, title: 'No time', type: 'Ride' },
      { dayIndex: 1, title: 'Evening', type: 'Ride', startTime: '17:30' },
      { dayIndex: 2, title: 'Rest', type: 'Rest' }
    ])

    await activate(event)

    const workouts = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(workouts.map((w: any) => w.startTime)).toEqual(['06:00', '17:30', null])
  })

  it('puts each session on its weekday when the plan starts midweek (CW-1272)', async () => {
    template([
      { dayIndex: 0, title: 'Monday', type: 'Ride' },
      { dayIndex: 3, title: 'Thursday', type: 'Ride' },
      { dayIndex: null, date: new Date('2026-03-03'), title: 'Old Tuesday', type: 'Ride' }
    ])

    await activate({ body: { startDate: '2026-01-08' } })

    const workouts = db.state.created[0].blocks.create[0].weeks.create[0].workouts.create
    expect(workouts.map((w: any) => [w.date.toISOString().slice(0, 10), w.dayIndex])).toEqual([
      ['2026-01-12', 0],
      ['2026-01-08', 3],
      ['2026-01-13', 1]
    ])
  })
})
