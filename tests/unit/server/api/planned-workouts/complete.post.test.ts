import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'

const { tx, publish, stored } = vi.hoisted(() => ({
  stored: { date: new Date('2026-12-10') } as Record<string, any>,
  tx: {
    $queryRaw: vi.fn(),
    workout: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn()
    },
    planAdherence: { deleteMany: vi.fn() },
    plannedWorkout: { findFirst: vi.fn(), update: vi.fn() }
  },
  publish: vi.fn()
}))

let saved: any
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
    update: vi.fn(async (_id: string, _userId: string, _data: object, check?: any) => {
      await check?.({ startTime: null, completedWorkouts: [], ...stored })
      saved = _data
      return { id: 'new', completed: true, date: stored.date }
    })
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

  it('checks for notes again before linking an activity', async () => {
    tx.plannedWorkout.findFirst.mockResolvedValueOnce({
      id: 'new',
      type: 'Note',
      date: new Date('2026-12-09')
    })
    await expect(complete()).rejects.toMatchObject({ statusCode: 409 })
    expect(tx.workout.update).not.toHaveBeenCalled()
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

    it('closes the ended days again after a past session was marked done', async () => {
      const { isNutritionTrackingEnabled } =
        await import('../../../../../server/utils/nutrition/feature')
      const { metabolicService } =
        await import('../../../../../server/utils/services/metabolicService')
      const recloseDays = vi.fn()
      Object.assign(metabolicService, { calculateFuelingPlanForDate: vi.fn(), recloseDays })
      vi.mocked(isNutritionTrackingEnabled).mockResolvedValueOnce(true)

      await markDone('2026-12-13T12:00:00Z')

      expect(recloseDays).toHaveBeenCalledWith('user-1', [stored.date])
    })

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

    it('refuses a plan that was moved to tomorrow after the request read it', async () => {
      stored.date = new Date('2026-12-11')
      try {
        await expect(markDone('2026-12-10T12:00:00Z')).rejects.toMatchObject({ statusCode: 400 })
      } finally {
        stored.date = new Date('2026-12-10')
      }
    })

    it('answers a repeat with the session as it is once a recording has completed it', async () => {
      Object.assign(stored, { completed: true, completedWorkouts: [{ id: 'recording' }] })
      saved = undefined
      try {
        await expect(markDone('2026-12-10T12:00:00Z')).resolves.toEqual({
          success: true,
          plannedWorkout: { id: 'new', date: new Date('2026-12-10') },
          workout: null
        })
        expect(saved).toBeUndefined()
      } finally {
        delete stored.completedWorkouts
        delete stored.completed
      }
    })

    it.each([
      [{ model: 'pro' }, { model: 'pro', wasSkippedBeforeDone: true }],
      [null, { wasSkippedBeforeDone: true }]
    ])(
      'notes beside the generation context %j that the workout was skipped',
      async (context, noted) => {
        Object.assign(stored, { completionStatus: 'SKIPPED', lastGenerationContext: context })
        try {
          await markDone('2026-12-10T12:00:00Z')
          expect(saved).toMatchObject({ completed: true, lastGenerationContext: noted })
          // A session without steps must not look as if it had some.
          expect(saved).not.toHaveProperty('structuredWorkout')
          // A repeated request changes nothing about it.
          Object.assign(stored, {
            completed: true,
            completionStatus: 'COMPLETED',
            lastGenerationContext: noted
          })
          await markDone('2026-12-10T12:00:00Z')
          expect(saved).not.toHaveProperty('lastGenerationContext')
        } finally {
          Object.assign(stored, {
            completed: false,
            completionStatus: 'PENDING',
            lastGenerationContext: null
          })
        }
      }
    )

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

  it('links the visible workout when the chosen one was merged into it meanwhile', async () => {
    const rows: Record<string, any> = {
      activity: { id: 'activity', isDuplicate: true, duplicateOf: 'primary' },
      primary: { id: 'primary', isDuplicate: false, duplicateOf: null }
    }
    const find = async ({ where }: any) => ({ userId: 'user-1', date: evening, ...rows[where.id] })
    tx.workout.findFirst.mockImplementation(find)
    tx.workout.findUnique.mockImplementation(find)

    await complete()

    expect(tx.workout.update).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ where: { id: 'primary' } })
    )
  })

  it('completes nothing when no visible workout stands for a merged one', async () => {
    const hidden = { id: 'activity', userId: 'user-1', date: evening, isDuplicate: true }
    tx.workout.findFirst.mockResolvedValue({ ...hidden, duplicateOf: null })
    tx.workout.findUnique.mockResolvedValue({ ...hidden, duplicateOf: null })

    await expect(complete()).rejects.toMatchObject({ statusCode: 409 })
    expect(tx.plannedWorkout.update).not.toHaveBeenCalled()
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
