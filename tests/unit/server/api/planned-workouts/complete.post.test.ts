import { beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'

const { tx, publish } = vi.hoisted(() => ({
  tx: {
    $queryRaw: vi.fn(),
    workout: { findFirst: vi.fn(), update: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    planAdherence: { deleteMany: vi.fn() },
    plannedWorkout: { findFirst: vi.fn(), update: vi.fn() }
  },
  publish: vi.fn()
}))

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    $transaction: vi.fn(async (run: (client: unknown) => unknown) => run(tx)),
    user: { findUnique: vi.fn(async () => ({ timezone: 'America/Los_Angeles' })) }
  }
}))
vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: publish }))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => false)
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({ metabolicService: {} }))
vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    getById: vi.fn(async () => ({ id: 'new', date: new Date('2026-12-10') })),
    update: vi.fn(async () => ({ id: 'new', completed: true }))
  }
}))

const complete = async () => {
  const handler = (await import('../../../../../server/api/planned-workouts/[id]/complete.post'))
    .default as any
  return handler({ context: { params: { id: 'new' } }, body: { workoutId: 'activity' } })
}

// 9 December, 20:00 in Los Angeles
const evening = new Date('2026-12-10T04:00:00Z')

describe('POST /api/planned-workouts/:id/complete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    tx.workout.findFirst.mockResolvedValue({
      id: 'activity',
      userId: 'user-1',
      date: evening,
      duplicateOf: null,
      plannedWorkoutId: 'old'
    })
    tx.plannedWorkout.findFirst.mockResolvedValue({ id: 'new', date: new Date('2026-12-09') })
    tx.workout.update.mockResolvedValue({ id: 'activity' })
    tx.plannedWorkout.update.mockResolvedValue({ id: 'new' })
  })

  describe('without an activity', () => {
    const markDone = async (now: string) => {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] })
      try {
        const handler = (
          await import('../../../../../server/api/planned-workouts/[id]/complete.post')
        ).default as any
        return await handler({ context: { params: { id: 'new' } }, body: {} })
      } finally {
        vi.useRealTimers()
      }
    }

    it('refuses a day after today where the athlete is', async () => {
      await expect(markDone('2026-12-10T04:00:00Z')).rejects.toMatchObject({ statusCode: 400 })
    })

    it.each([
      ['2026-12-09T20:00:00Z', 'accepts', '09:00 on 10 December in Auckland'],
      ['2026-12-09T09:00:00Z', 'refuses', 'still 9 December everywhere']
    ])('without a time zone, at %s %s the day (%s)', async (now, answer) => {
      vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ timezone: null } as any)
      const result = markDone(now)
      if (answer === 'accepts') await expect(result).resolves.toMatchObject({ success: true })
      else await expect(result).rejects.toMatchObject({ statusCode: 400 })
    })

    it('accepts today', async () => {
      await expect(markDone('2026-12-10T12:00:00Z')).resolves.toMatchObject({ success: true })
    })
  })

  it('refuses an activity of another local day', async () => {
    tx.plannedWorkout.findFirst.mockResolvedValue({ id: 'new', date: new Date('2026-12-10') })

    await expect(complete()).rejects.toMatchObject({
      statusCode: 400,
      message: 'Workout and planned workout must be on the same day to link.'
    })
    expect(tx.workout.update).not.toHaveBeenCalled()
  })

  it.each([
    [0, ['new', 'old']],
    [1, ['new']]
  ])(
    'plans the previous workout again unless one of %i other activities completes it',
    async (others, updated) => {
      tx.workout.count.mockResolvedValue(others)

      await expect(complete()).resolves.toMatchObject({
        plannedWorkout: { id: 'new' },
        workout: { id: 'activity' }
      })

      expect(tx.plannedWorkout.update.mock.calls.map(([args]) => args.where.id)).toEqual(updated)
      expect(publish).toHaveBeenCalledWith('user-1', expect.objectContaining({ entityId: 'old' }))
    }
  )
})
