import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'
import { isNutritionTrackingEnabled } from '../../../../../server/utils/nutrition/feature'
import unlinkHandler from '../../../../../server/api/workouts/[id]/unlink.post'
import mergeHandler from '../../../../../server/api/workouts/merge.post'
import { linkWorkoutToMatchingPlannedWorkout } from '../../../../../server/utils/planned-workout-linking'

// Hoisted so the globals exist when the handler modules are evaluated.
const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('recalculateStressAfterDate', async () => {})

  return { workouts: [] as any[], planned: {} as any }
})

vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => {
  const matches = (row: any, where: any): boolean =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some((clause: any) => matches(row, clause))
      if (value?.in) return value.in.includes(row[key])
      if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not
      return row[key] === value
    })
  const client: any = {
    workout: {
      findFirst: vi.fn(async ({ where }) => db.workouts.find((w) => matches(w, where)) ?? null),
      findMany: vi.fn(async ({ where }) => db.workouts.filter((w) => matches(w, where))),
      count: vi.fn(async ({ where }) => db.workouts.filter((w) => matches(w, where)).length),
      update: vi.fn(async ({ where, data }) =>
        Object.assign(
          db.workouts.find((w) => w.id === where.id)!,
          data
        )
      ),
      updateMany: vi.fn(async ({ where, data }) => {
        const rows = db.workouts.filter((w) => matches(w, where))
        rows.forEach((w) => Object.assign(w, data))
        return { count: rows.length }
      })
    },
    plannedWorkout: {
      findMany: vi.fn(async () => (db.planned.completed ? [] : [db.planned])),
      update: vi.fn(async ({ data }) => Object.assign(db.planned, data))
    }
  }
  client.$transaction = vi.fn(async (fn: any) => fn(client))
  return { prisma: client }
})

vi.mock('../../../../../server/utils/date', () => ({
  getUserTimezone: vi.fn(async () => 'UTC'),
  formatUserDate: vi.fn((date: Date) => date.toISOString().slice(0, 10))
}))

vi.mock('../../../../../server/utils/activity-realtime', () => ({
  publishActivityEvent: vi.fn()
}))

vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn()
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: { refreshFuelingPlanForWorkout: vi.fn() }
}))

const workout = (id: string, plannedWorkoutId: string | null) => ({
  id,
  userId: 'user-1',
  plannedWorkoutId,
  isDuplicate: false,
  duplicateOf: null as string | null,
  autoLinkDisabledAt: null as Date | null,
  date: new Date('2026-03-28T12:00:00Z')
})

const unlink = (id: string) => (unlinkHandler as any)({ context: { params: { id } } })

describe('POST /api/workouts/[id]/unlink', () => {
  beforeEach(() => {
    vi.mocked(prisma.plannedWorkout.update).mockClear()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
    db.planned = { id: 'plan-1', completed: true, completionStatus: 'COMPLETED' }
  })

  it('reopens the plan after merging a linked duplicate and unlinking the primary', async () => {
    db.workouts = [workout('a', null), workout('b', 'plan-1')]

    await (mergeHandler as any)({ body: { primaryWorkoutId: 'a', secondaryWorkoutId: 'b' } })
    await unlink('a')

    expect(db.planned).toMatchObject({ completed: false, completionStatus: 'PENDING' })
  })

  it('keeps the plan completed while another visible workout is linked', async () => {
    db.workouts = [workout('a', 'plan-1'), workout('b', 'plan-1')]

    await unlink('a')

    expect(db.planned).toMatchObject({ completed: true, completionStatus: 'COMPLETED' })
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
  })

  it('keeps an unlinked activity unlinked when it is matched again', async () => {
    db.workouts = [workout('a', 'plan-1')]

    await unlink('a')
    const result = await linkWorkoutToMatchingPlannedWorkout({ ...db.workouts[0] })

    expect(result.linked).toBe(false)
    expect(db.workouts[0].plannedWorkoutId).toBeNull()
    expect(db.planned).toMatchObject({ completed: false, completionStatus: 'PENDING' })
  })

  it('applies the unlink to merged copies of the activity', async () => {
    db.workouts = [
      workout('a', 'plan-1'),
      { ...workout('b', 'plan-1'), isDuplicate: true, duplicateOf: 'a' },
      workout('other', null)
    ]

    await unlink('a')

    expect(db.workouts[1]).toMatchObject({ plannedWorkoutId: null })
    expect(db.workouts[1].autoLinkDisabledAt).toBeInstanceOf(Date)
    expect(db.workouts[2].autoLinkDisabledAt).toBeNull()
  })

  it('does not unlink a workout owned by someone else', async () => {
    db.workouts = [{ ...workout('a', 'plan-1'), userId: 'user-2' }]

    await expect(unlink('a')).rejects.toMatchObject({ statusCode: 404 })
    expect(db.planned.completed).toBe(true)
  })
})
