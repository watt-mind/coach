import { beforeEach, describe, expect, it, vi } from 'vitest'

import deleteHandler from '../../../../../server/api/workouts/[id].delete'
import { requireAuth } from '../../../../../server/utils/auth-guard'
import { metabolicService } from '../../../../../server/utils/services/metabolicService'

// Hoisted so the globals exist when the handler module is evaluated.
const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return { workouts: [] as any[], planned: {} as any, failPlanUpdate: false }
})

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
vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any) =>
    Object.entries(where).every(([key, value]) => row[key] === value)
  const client: any = {
    $queryRaw: vi.fn(),
    fitFile: { deleteMany: vi.fn() },
    workout: {
      findFirst: vi.fn(async ({ where }) => db.workouts.find((w) => matches(w, where)) ?? null),
      count: vi.fn(async ({ where }) => db.workouts.filter((w) => matches(w, where)).length),
      delete: vi.fn(async ({ where }) => {
        const row = db.workouts.find((w) => matches(w, where))
        db.workouts = db.workouts.filter((w) => w !== row)
        return row
      })
    },
    plannedWorkout: {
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
    db.planned = { ...completed }
    db.workouts = [workout('a', 'plan-1'), workout('copy', 'plan-1', true)]
  })

  it('returns the plan to pending when its last linked activity is deleted', async () => {
    await remove('a')

    expect(db.planned).toEqual(pending)
    expect(metabolicService.refreshFuelingPlanForWorkout).toHaveBeenCalled()
  })

  it('keeps the plan completed while another activity is linked', async () => {
    db.workouts.push(workout('b', 'plan-1'))

    await remove('a')

    expect(db.planned).toEqual(completed)
  })

  it('leaves plans alone for an unlinked activity', async () => {
    db.workouts.push(workout('free', null))

    await remove('free')

    expect(db.planned).toEqual(completed)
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
    expect(metabolicService.refreshFuelingPlanForWorkout).not.toHaveBeenCalled()
  })
})
