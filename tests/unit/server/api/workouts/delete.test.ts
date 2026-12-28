import { beforeEach, describe, expect, it, vi } from 'vitest'

import deleteHandler from '../../../../../server/api/workouts/[id].delete'
import {
  refreshCompletedDays,
  refreshReopenedPlanDay
} from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import { publishActivityEvent } from '../../../../../server/utils/activity-realtime'
import { requireAuth } from '../../../../../server/utils/auth-guard'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'
import { pbDetectionService } from '../../../../../server/utils/services/pbDetectionService'
import { prisma } from '../../../../../server/utils/db'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'
import { notificationEventId } from '../../../../../server/utils/notifications'

// Hoisted so the globals exist when the handler module is evaluated.
const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return {
    workouts: [] as any[],
    planned: {} as any,
    failPlanUpdate: false,
    user: {} as any,
    bests: [] as any[],
    streams: {} as Record<string, any>,
    history: [] as any[]
  }
})

vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../../../server/utils/auth-guard', () => ({ requireAuth: vi.fn() }))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => true)
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { refreshFuelingPlanForWorkout: vi.fn() }
}))
vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshCompletedDays: vi.fn(),
  refreshReopenedPlanDay: vi.fn()
}))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(async () => ({ id: 'run-1' }))
}))
vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn(async (records: any[]) => records),
  workoutStreamRepository: {
    findSeriesByWorkoutIds: vi.fn(
      async (ids: string[]) =>
        new Map(ids.filter((id) => db.streams[id]).map((id) => [id, db.streams[id]]))
    )
  }
}))
vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, value]) => row[key] === value)
  const client: any = {
    $queryRaw: vi.fn(async () => [{ isDuplicate: false }]),
    $executeRaw: vi.fn(),
    user: {
      findUnique: vi.fn(async () => ({ ...db.user })),
      update: vi.fn(async ({ data }) => Object.assign(db.user, data, { updatedAt: new Date() }))
    },
    fitFile: { deleteMany: vi.fn() },
    userNotification: { deleteMany: vi.fn() },
    workoutStream: { findMany: vi.fn(async () => []) },
    workoutStreamV2: { findMany: vi.fn(async () => []) },
    workoutExercise: { findMany: vi.fn(async () => []) },
    personalBest: {
      findMany: vi.fn(async ({ where }) => db.bests.filter((b) => matches(b, where))),
      findUnique: vi.fn(
        async ({ where }) => db.bests.find((b) => matches(b, where.userId_type)) ?? null
      ),
      deleteMany: vi.fn(async ({ where }) => {
        db.bests = db.bests.filter((b) => !matches(b, where))
      }),
      upsert: vi.fn(async ({ create }) => db.bests.push(create))
    },
    metricHistory: { create: vi.fn(async ({ data }) => db.history.push(data)) },
    workout: {
      findMany: vi.fn(async ({ where }) => db.workouts.filter((w) => matches(w, where))),
      findFirst: vi.fn(async ({ where }) => db.workouts.find((w) => matches(w, where)) ?? null),
      update: vi.fn(async ({ where, data }) =>
        Object.assign(
          db.workouts.find((w) => matches(w, where)),
          data
        )
      ),
      updateMany: vi.fn(),
      count: vi.fn(async ({ where }) => db.workouts.filter((w) => matches(w, where)).length),
      delete: vi.fn(async ({ where }) => {
        const row = db.workouts.find((w) => matches(w, where))
        db.workouts = db.workouts.filter((w) => w !== row)
        return row
      })
    },
    plannedWorkout: {
      findFirst: vi.fn(async () => db.planned),
      update: vi.fn(async ({ data }) => {
        if (db.failPlanUpdate) throw new Error('write failed')
        return Object.assign(db.planned, data)
      })
    }
  }
  // Rolls the rows back when the callback throws
  client.$transaction = vi.fn(async (run: any) => {
    const before = [...db.workouts]
    try {
      return await run(client)
    } catch (error) {
      db.workouts = before
      throw error
    }
  })
  return { prisma: client }
})

const workout = (id: string, plannedWorkoutId: string | null, isDuplicate = false) => ({
  type: 'Ride',
  id,
  userId: 'user-1',
  date: new Date('2026-03-10T08:00:00.000Z'),
  plannedWorkoutId,
  isDuplicate
})
const remove = (id: string) => (deleteHandler as any)({ context: { params: { id } } })
const completed = { completed: true, completionStatus: 'COMPLETED' }
const pending = { completed: false, completionStatus: 'PENDING' }

describe('DELETE /api/workouts/:id', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    db.failPlanUpdate = false
    db.user = { personalBestsBackfilledAt: null }
    db.planned = { ...completed }
    db.workouts = [workout('a', 'plan-1'), workout('copy', 'plan-1', true)]
  })

  it('also refreshes the day of the reopened session', async () => {
    db.workouts = [workout('a', 'plan-1')]
    await remove('a')

    expect(refreshReopenedPlanDay).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      new Date('2026-03-10T08:00:00.000Z'),
      'WorkoutDelete'
    )
  })

  it('returns the plan to pending when its last linked activity is deleted', async () => {
    await remove('a')

    expect(db.planned).toEqual(pending)
    expect(metabolicService.refreshFuelingPlanForWorkout).toHaveBeenCalled()
    // Other open pages reload
    expect(publishActivityEvent).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      expect.objectContaining({ entityType: 'workout', entityId: 'a', reason: 'deleted' })
    )
  })

  it('keeps the plan completed while another activity is linked', async () => {
    db.workouts.push(workout('b', 'plan-1'))

    await remove('a')

    expect(db.planned).toEqual(completed)
  })

  it('removes the notice of its analysis, which would open nothing (CW-1540)', async () => {
    db.workouts = [workout('w1', null)]

    await remove('w1')

    expect(prisma.userNotification.deleteMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        id: { in: [notificationEventId('user-1', 'workout-analysis:w1')] }
      }
    })
  })

  it('leaves plans alone for an unlinked activity', async () => {
    db.workouts.push(workout('free', null))

    await remove('free')

    expect(db.planned).toEqual(completed)
  })

  it('does not bring back a plan of a copy after the athlete unlinked the activity', async () => {
    db.planned = { ...pending }
    db.workouts = [
      workout('a', null),
      { ...workout('copy', 'plan-1', true), duplicateOf: 'a', autoLinkDisabledAt: new Date() }
    ]

    await remove('a')

    expect(db.workouts).toMatchObject([{ id: 'copy', isDuplicate: false, plannedWorkoutId: null }])
  })

  it('refreshes the day of the copy that shows again on another day', async () => {
    const shownOn = new Date('2026-03-11T08:00:00.000Z')
    db.workouts = [
      workout('a', null),
      { ...workout('copy', null, true), duplicateOf: 'a', date: shownOn }
    ]

    await remove('a')

    expect(refreshCompletedDays).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      [shownOn],
      'WorkoutDelete'
    )
  })

  it("does not delete another user's activity", async () => {
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-2' } as any)

    await expect(remove('a')).rejects.toMatchObject({ statusCode: 404 })
    expect(db.workouts).toHaveLength(2)
  })

  it('keeps the activity when the plan cannot be updated', async () => {
    db.failPlanUpdate = true

    await expect(remove('a')).rejects.toMatchObject({ statusCode: 500 })
    expect(db.workouts).toHaveLength(2)
    expect(publishActivityEvent).not.toHaveBeenCalled()
    expect(metabolicService.refreshFuelingPlanForWorkout).not.toHaveBeenCalled()
  })

  describe('personal bests', () => {
    const best = (type: string, value: number, workoutId: string | null, userId = 'user-1') => ({
      userId,
      type,
      category: type.startsWith('RUN_') ? 'RUN' : 'CYCLE',
      value,
      workoutId
    })
    const ride = (watts: number) => ({
      time: Array.from({ length: 11 }, (_, i) => i),
      watts: Array(11).fill(watts)
    })
    const power = () => db.bests.find((b) => b.userId === 'user-1' && b.type === 'POWER_5S')

    beforeEach(() => {
      db.workouts = ['spike', 'good', 'easy', 'copy'].map((id) => workout(id, null, id === 'copy'))
      db.streams = { spike: ride(2000), good: ride(400), easy: ride(200), copy: ride(900) }
      db.bests = [
        best('POWER_5S', 2000, 'spike'),
        best('RUN_5K', 1200, 'good'),
        best('POWER_5S', 1500, 'other', 'user-2'),
        best('POWER_1M', 300, null)
      ]
      db.history = []
    })

    it('removes the deleted workout record immediately and restores the next best in the background job', async () => {
      await remove('spike')

      expect(power()).toBeUndefined()
      expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
        'rebuild-personal-bests',
        { userId: 'user-1', mode: 'rebuild', types: ['POWER_5S'] },
        { concurrencyKey: 'user-1', tags: ['user:user-1'] }
      )

      const [, payload] = vi.mocked(dispatchTask).mock.calls[0]!
      await pbDetectionService.rebuildPBs(payload.userId, payload.types)

      expect(power()).toMatchObject({ value: 400, workoutId: 'good' })
      expect(db.bests).toHaveLength(4)
      expect(db.history).toEqual([])
    })

    it('has the next profile read rebuild the records when the job never starts', async () => {
      const backfilledAt = new Date('2026-01-01')
      db.user = { personalBestsBackfilledAt: backfilledAt }
      let duringDispatch: unknown
      vi.mocked(dispatchTask).mockImplementationOnce(async () => {
        duringDispatch = db.user.personalBestsBackfilledAt
        return { id: 'run-1' } as any
      })

      await remove('spike')

      expect(duringDispatch).toBeNull()
      expect(vi.mocked(dispatchTask).mock.calls[0]![1]).toMatchObject({
        clearedMarker: { backfilledAt, clearedAt: db.user.updatedAt }
      })
    })

    it('clears the record when no remaining workout supports it', async () => {
      db.streams = { spike: ride(2000) }

      await remove('spike')

      expect(power()).toBeUndefined()
      const [, payload] = vi.mocked(dispatchTask).mock.calls[0]!
      await pbDetectionService.rebuildPBs(payload.userId, payload.types)

      expect(power()).toBeUndefined()
      expect(db.bests).toHaveLength(3)
    })

    it('has the copy that takes its place checked for records of its own', async () => {
      Object.assign(
        db.workouts.find((w) => w.id === 'copy')!,
        {
          duplicateOf: 'easy',
          exercises: []
        }
      )

      await remove('easy')

      expect(db.workouts.find((w) => w.id === 'copy')).toMatchObject({ isDuplicate: false })
      expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
        'rebuild-personal-bests',
        { userId: 'user-1', mode: 'rebuild', types: [], detectWorkoutId: 'copy' },
        { concurrencyKey: 'user-1', tags: ['user:user-1'] }
      )
    })

    it('leaves records alone and skips the job when the deleted workout set none', async () => {
      const before = [...db.bests]

      await remove('easy')

      expect(db.bests).toEqual(before)
      expect(dispatchTask).not.toHaveBeenCalled()
      expect(prisma.user.update).not.toHaveBeenCalled()
    })
  })
})
