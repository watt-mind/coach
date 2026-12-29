import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  weekOwners: { 'own-week': 'user-1', 'other-week': 'user-2' } as Record<string, string>,
  createWorkout: vi.fn(),
  updateWorkout: vi.fn(),
  sync: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => {
  const prisma: any = {
    $queryRaw: async () => [],
    $transaction: async (run: any) => run(prisma),
    trainingWeek: {
      findFirst: async ({ where }: any) =>
        h.weekOwners[where.id] && h.weekOwners[where.id] === where.block?.plan?.userId
          ? { id: where.id, startDate: new Date('2027-01-04'), endDate: new Date('2027-01-10') }
          : null
    },
    trainingAvailability: { findFirst: async () => null },
    user: { findUnique: async () => ({ defaultWorkoutStartTime: null }) },
    integration: { findFirst: async () => ({ id: 'integration-1', settings: {} }) },
    plannedWorkout: {
      findUnique: async () => ({
        id: 'workout-1',
        userId: 'user-1',
        date: new Date('2027-01-04')
      }),
      create: h.createWorkout,
      update: h.updateWorkout
    }
  }
  return { prisma }
})
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/intervals', () => ({
  isIntervalsEventId: vi.fn()
}))
vi.mock('../../../../../server/utils/intervals-sync', () => ({
  syncPlannedWorkoutToIntervals: h.sync
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({ metabolicService: {} }))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => false)
}))
vi.mock('../../../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: {}
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('getRouterParam', () => 'workout-1')
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

const createHandler = (await import('../../../../../server/api/planned-workouts/index.post'))
  .default as any
const linkHandler = (await import('../../../../../server/api/workouts/planned/[id]/link.post'))
  .default as any

const create = (body: object) =>
  createHandler({ body: { date: '2027-01-04', title: 'Ride', ...body } })
const link = (trainingWeekId: string) => linkHandler({ body: { trainingWeekId } })

describe('training week of a planned workout (CW-674)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    let saved: object
    h.createWorkout.mockImplementation(async ({ data }: any) => (saved = { id: 'new', ...data }))
    h.updateWorkout.mockImplementation(async ({ data }: any) => ({ ...saved, ...data }))
    h.sync.mockResolvedValue({ success: true, synced: true, result: { id: 123 } })
  })

  it.each(['other-week', 'missing-week'])('refuses %s before any write or sync', async (weekId) => {
    const refusal = { statusCode: 404, message: 'Training week not found' }

    await expect(create({ trainingWeekId: weekId })).rejects.toMatchObject(refusal)
    await expect(link(weekId)).rejects.toMatchObject(refusal)

    expect(h.sync).not.toHaveBeenCalled()
    expect(h.createWorkout).not.toHaveBeenCalled()
    expect(h.updateWorkout).not.toHaveBeenCalled()
  })

  it('accepts a week of the user', async () => {
    await expect(create({ trainingWeekId: 'own-week' })).resolves.toMatchObject({
      workout: { trainingWeekId: 'own-week' }
    })
    await expect(link('own-week')).resolves.toEqual({ success: true })
    expect(h.updateWorkout).toHaveBeenCalledWith({
      where: { id: 'workout-1' },
      data: { trainingWeekId: 'own-week' }
    })
  })

  it('creates a workout without a week', async () => {
    const { workout } = await create({})
    expect(workout).not.toHaveProperty('trainingWeekId')
  })

  it('keeps the status of a refused request and answers 500 to other failures', async () => {
    await expect(create({ title: '' })).rejects.toMatchObject({ statusCode: 400 })

    h.createWorkout.mockRejectedValue(new Error('database down'))
    await expect(create({})).rejects.toMatchObject({ statusCode: 500 })
  })
})
