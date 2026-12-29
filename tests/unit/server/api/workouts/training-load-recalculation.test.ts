import { beforeEach, describe, expect, it, vi } from 'vitest'

import { recalculateStressAfterDate } from '../../../../../server/utils/calculate-workout-stress'
import patchHandler from '../../../../../server/api/workouts/[id].patch'
import deleteHandler from '../../../../../server/api/workouts/[id].delete'
import promoteHandler from '../../../../../server/api/workouts/[id]/promote.post'

// Hoisted so the globals exist when the handler modules are evaluated.
const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  return { workouts: [] as any[] }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1' } }))
}))
vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  recalculateStressAfterDate: vi.fn()
}))
vi.mock('../../../../../server/utils/normalize-tss', () => ({
  normalizeTSS: vi.fn(async () => ({ tss: null }))
}))
vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn(async () => false)
}))
vi.mock('../../../../../server/utils/services/metabolicService', () => ({ metabolicService: {} }))

vi.mock('../../../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamsToWorkouts: vi.fn(async (rows: any[]) => rows)
}))
vi.mock('../../../../../server/utils/db', () => {
  const byId = async ({ where }: any) => {
    const row = db.workouts.find((w) => w.id === where.id)
    return row ? { ...row } : null
  }
  const client: any = {
    user: {
      findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: null })),
      update: vi.fn(async () => ({ updatedAt: new Date() }))
    },
    fitFile: { deleteMany: vi.fn() },
    userNotification: { deleteMany: vi.fn() },
    workoutStream: { findMany: vi.fn(async () => []) },
    workoutStreamV2: { findMany: vi.fn(async () => []) },
    workoutExercise: { findMany: vi.fn(async () => []) },
    $queryRaw: vi.fn(async () => []),
    personalBest: { findMany: vi.fn(async () => []), updateMany: vi.fn() },
    workout: {
      findFirst: vi.fn(byId),
      findUnique: vi.fn(byId),
      findMany: vi.fn(async ({ where }) =>
        db.workouts.filter((w) => w.duplicateOf === where.duplicateOf)
      ),
      update: vi.fn(async ({ where, data }) => ({
        ...Object.assign(
          db.workouts.find((w) => w.id === where.id),
          data
        )
      })),
      updateMany: vi.fn(),
      delete: vi.fn(async ({ where }) => {
        const row = db.workouts.find((w) => w.id === where.id)
        db.workouts = db.workouts.filter((w) => w.id !== where.id)
        return row
      })
    }
  }
  client.$transaction = vi.fn(async (run: any) => run(client))
  return { prisma: client }
})
vi.mock('../../../../../server/utils/repositories/workoutRepository', async () => {
  const { prisma } = await import('../../../../../server/utils/db')
  return {
    workoutRepository: {
      getById: (id: string) => prisma.workout.findFirst({ where: { id } }),
      markAnalysisOutdated: vi.fn(),
      update: (id: string, data: any) => prisma.workout.update({ where: { id }, data })
    }
  }
})

const date = new Date('2026-03-10T08:00:00.000Z')
const earlier = new Date('2026-03-04T08:00:00.000Z')
const later = new Date('2026-03-20T08:00:00.000Z')

const call = (handler: any, id: string, body?: any) =>
  handler({ context: { params: { id } }, body })
const patch = (body: any, id = 'w') => call(patchHandler, id, body)

describe('training load after workout changes', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(recalculateStressAfterDate).mockResolvedValue(1)
    db.workouts = [
      { id: 'w', userId: 'user-1', date, tss: 50, ctl: 1, atl: 2, isDuplicate: false },
      { id: 'copy', userId: 'user-1', date: earlier, tss: 60, isDuplicate: true, duplicateOf: 'w' }
    ]
  })

  it.each([
    ['a later date', { date: later.toISOString() }, date],
    ['an earlier date', { date: earlier.toISOString() }, earlier],
    ['another TSS', { tss: 80 }, date],
    ['no TSS', { tss: null }, date]
  ])('recalculates from the earliest affected date after an edit to %s', async (_n, body, from) => {
    await patch(body)

    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user-1', from]])
  })

  it('recalculates when the load of a workout without TSS changes', async () => {
    Object.assign(db.workouts[0], { tss: null, trainingLoad: 40 })

    await patch({ trainingLoad: 70 })

    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user-1', date]])
  })

  it('recalculates for a training load that replaces the TSS', async () => {
    await patch({ trainingLoad: 70 })

    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user-1', date]])
  })

  it('returns the recalculated loads', async () => {
    vi.mocked(recalculateStressAfterDate).mockImplementation(async () => {
      Object.assign(db.workouts[0], { ctl: 11, atl: 22 })
      return 1
    })

    expect((await patch({ tss: 80 })).workout).toMatchObject({ tss: 80, ctl: 11, atl: 22 })
  })

  it('does not recalculate when neither date nor TSS changes, or for a duplicate', async () => {
    await patch({ title: 'New', tss: 50, date: date.toISOString() })
    await patch({ tss: 90 }, 'copy')
    await call(deleteHandler, 'copy')

    expect(recalculateStressAfterDate).not.toHaveBeenCalled()
  })

  it('rejects an invalid date without saving anything', async () => {
    await expect(patch({ title: 'New', date: 'nope' })).rejects.toMatchObject({ statusCode: 400 })

    expect(db.workouts[0].title).toBeUndefined()
  })

  it('shows the hidden copy of a deleted workout and recalculates from the earlier of both', async () => {
    vi.mocked(recalculateStressAfterDate).mockImplementation(async () => {
      expect(db.workouts.map((w) => w.id)).toEqual(['copy'])
      return 1
    })

    await call(deleteHandler, 'w')

    expect(db.workouts).toMatchObject([{ id: 'copy', isDuplicate: false, duplicateOf: null }])
    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user-1', earlier]])
  })

  it('recalculates from its own day after a workout without copies is deleted', async () => {
    db.workouts = db.workouts.slice(0, 1)

    await call(deleteHandler, 'w')

    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user-1', date]])
  })

  it('recalculates from the earlier of both workouts after a promotion', async () => {
    await call(promoteHandler, 'copy')

    expect(vi.mocked(recalculateStressAfterDate).mock.calls).toEqual([['user-1', earlier]])
  })

  it('still reports success when only the recalculation fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(recalculateStressAfterDate).mockRejectedValue(new Error('timeout'))

    await expect(patch({ tss: 80 })).resolves.toMatchObject({ success: true })
    await expect(call(promoteHandler, 'copy')).resolves.toEqual({ success: true })
    await expect(call(deleteHandler, 'copy')).resolves.toEqual({ success: true })
  })
})
