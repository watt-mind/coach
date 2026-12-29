import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../server/utils/session'
import { prisma } from '../../../../../server/utils/db'
import { isNutritionTrackingEnabled } from '../../../../../server/utils/nutrition/feature'
import { refreshReopenedPlanDay } from '../../../../../server/utils/nutrition/refresh-stored-fueling'
import unlinkHandler from '../../../../../server/api/workouts/[id]/unlink.post'
import linkHandler from '../../../../../server/api/workouts/[id]/link.post'
import { publishActivityEvent } from '../../../../../server/utils/activity-realtime'
import mergeHandler from '../../../../../server/api/workouts/merge.post'
import completeHandler from '../../../../../server/api/planned-workouts/[id]/complete.post'
import {
  linkWorkoutToMatchingPlannedWorkout,
  linkWorkoutToPairedPlannedWorkout
} from '../../../../../server/utils/planned-workout-linking'

// Hoisted so the globals exist when the handler modules are evaluated.
const markAnalysisOutdated = vi.hoisted(() =>
  vi.fn(async (_id: string, _statuses?: string[]) => true)
)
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
      if (key === 'NOT') return !matches(row, value)
      if (value?.has) return row[key]?.includes(value.has) ?? false
      if (value?.equals) return JSON.stringify(row[key]) === JSON.stringify(value.equals)
      if (key === 'OR') return value.some((clause: any) => matches(row, clause))
      if (value?.gte) return row[key] >= value.gte && row[key] <= value.lte
      if (value?.in) return value.in.includes(row[key])
      if (value && typeof value === 'object' && 'not' in value) return row[key] !== value.not
      return row[key] === value
    })
  const client: any = {
    workout: {
      findUnique: vi.fn(async ({ where }) => db.workouts.find((w) => matches(w, where)) ?? null),
      findFirst: vi.fn(async ({ where }) => {
        const row = db.workouts.find((w) => matches(w, where))
        return row ? { ...row } : null
      }),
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
    personalBest: { updateMany: vi.fn() },
    user: {
      findUnique: vi.fn(async () => ({ personalBestsBackfilledAt: null })),
      update: vi.fn(async () => ({ updatedAt: new Date() }))
    },
    planAdherence: { deleteMany: vi.fn() },
    plannedWorkout: {
      findFirst: vi.fn(async () => ({ ...db.planned, date: new Date('2026-03-28') })),
      findMany: vi.fn(async () => (db.planned.completed ? [] : [db.planned])),
      findUnique: vi.fn(async () => db.planned),
      update: vi.fn(async ({ data }) => Object.assign(db.planned, data)),
      updateMany: vi.fn(async ({ data }) => {
        Object.assign(db.planned, data)
        return { count: 1 }
      })
    }
  }
  client.$queryRaw = vi.fn(async () => [db.planned])
  client.$transaction = vi.fn(async (fn: any) => fn(client))
  return { prisma: client }
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn(async () => ({ id: 'user-1' }))
}))

vi.mock('../../../../../server/utils/repositories/plannedWorkoutRepository', () => ({
  plannedWorkoutRepository: {
    getById: vi.fn(async () => db.planned),
    update: vi.fn(async (_id, _userId, data) => Object.assign(db.planned, data))
  }
}))

vi.mock('../../../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    markAnalysisOutdated,
    getById: vi.fn(async (id: string) => db.workouts.find((w) => w.id === id) ?? null),
    update: vi.fn(async (id: string, { plannedWorkout, ...data }: any) =>
      Object.assign(
        db.workouts.find((w) => w.id === id)!,
        data,
        { plannedWorkoutId: plannedWorkout.connect.id }
      )
    )
  }
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC'),
  formatUserDate: vi.fn((date: Date) => date.toISOString().slice(0, 10)),
  formatDateUTC: vi.fn((date: Date) => date.toISOString().slice(0, 10))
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

vi.mock('../../../../../server/utils/nutrition/refresh-stored-fueling', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  refreshReopenedPlanDay: vi.fn()
}))

const workout = (id: string, plannedWorkoutId: string | null) => ({
  id,
  userId: 'user-1',
  plannedWorkoutId,
  isDuplicate: false,
  duplicateOf: null as string | null,
  separatedFromIds: [] as string[],
  autoLinkDisabledAt: null as Date | null,
  date: new Date('2026-03-28T12:00:00Z')
})

const unlink = (id: string, body?: object) =>
  (unlinkHandler as any)({ context: { params: { id } }, body })

describe('POST /api/workouts/[id]/unlink', () => {
  beforeEach(() => {
    vi.mocked(prisma.plannedWorkout.update).mockClear()
    markAnalysisOutdated.mockClear()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
    db.planned = { id: 'plan-1', completed: true, completionStatus: 'COMPLETED' }
  })

  it('also refreshes the day of the reopened session', async () => {
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(true)
    db.workouts = [workout('a', 'plan-1')]

    await unlink('a')

    expect(refreshReopenedPlanDay).toHaveBeenCalledWith(
      'user-1',
      'plan-1',
      db.workouts[0].date,
      'WorkoutUnlink'
    )
  })

  it('protects a manual pairing until its plan is deleted and allows subsequent provider changes', async () => {
    db.workouts = [
      { ...workout('a', 'chosen'), manuallyEditedFields: ['title', 'plannedWorkoutId'] }
    ]
    const pair = (id: string) => linkWorkoutToPairedPlannedWorkout('user-1', 'a', id)
    await pair('plan-1')
    expect(db.workouts[0].plannedWorkoutId).toBe('chosen')
    db.workouts[0].plannedWorkoutId = null
    await pair('plan-1')
    expect(db.workouts[0]).toMatchObject({
      plannedWorkoutId: 'plan-1',
      manuallyEditedFields: ['title']
    })
    expect(markAnalysisOutdated).not.toHaveBeenCalled()
    await pair('plan-2')
    expect(db.workouts[0].plannedWorkoutId).toBe('plan-2')
    expect(markAnalysisOutdated.mock.calls).toEqual([['a', ['COMPLETED']]])
  })

  it('keeps the athlete’s plan when a manual merge is followed by provider pairing', async () => {
    db.workouts = [
      { ...workout('a', null), manuallyEditedFields: ['title'] },
      { ...workout('b', 'plan-1'), manuallyEditedFields: ['plannedWorkoutId'] }
    ]
    await (mergeHandler as any)({ body: { primaryWorkoutId: 'a', secondaryWorkoutId: 'b' } })
    await linkWorkoutToPairedPlannedWorkout('user-1', 'a', 'plan-2')
    expect(db.workouts[0]).toMatchObject({
      plannedWorkoutId: 'plan-1',
      manuallyEditedFields: ['title', 'plannedWorkoutId', 'chosenCopy']
    })
  })

  it('keeps a session ticked off without a recording complete after linking and unlinking', async () => {
    db.planned = {
      id: 'plan-1',
      date: new Date('2026-03-01'),
      completed: false,
      completionStatus: 'PENDING'
    }
    db.workouts = [workout('a', null)]
    await (completeHandler as any)({ context: { params: { id: 'plan-1' } }, body: {} })
    await linkWorkoutToPairedPlannedWorkout('user-1', 'a', 'plan-1')
    expect(db.workouts[0].plannedWorkoutId).toBe('plan-1')
    await unlink('a')
    expect(db.planned).toMatchObject({ completed: true, completionStatus: 'COMPLETED' })
  })

  it('reopens the plan after merging a linked duplicate and unlinking the primary', async () => {
    db.workouts = [workout('a', null), workout('b', 'plan-1')]

    await (mergeHandler as any)({ body: { primaryWorkoutId: 'a', secondaryWorkoutId: 'b' } })
    await unlink('a')

    expect(db.planned).toMatchObject({ completed: false, completionStatus: 'PENDING' })
  })

  it('refuses to unlink from another plan than the one the athlete saw', async () => {
    db.workouts = [workout('a', 'plan-1')]

    await expect(unlink('a', { plannedWorkoutId: 'plan-0' })).rejects.toMatchObject({
      statusCode: 409
    })
    expect(db.workouts[0]).toMatchObject({ plannedWorkoutId: 'plan-1', autoLinkDisabledAt: null })
    expect(db.planned.completed).toBe(true)

    await unlink('a', { plannedWorkoutId: 'plan-1' })
    expect(db.workouts[0].plannedWorkoutId).toBeNull()
  })

  it('locks the plan before it counts what is still linked', async () => {
    db.workouts = [workout('a', 'plan-1')]
    vi.mocked(prisma.$queryRaw).mockClear()
    vi.mocked(prisma.workout.count).mockClear()

    await unlink('a')

    expect(vi.mocked(prisma.$queryRaw).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(prisma.workout.count).mock.invocationCallOrder[0]!
    )
  })

  it('marks the analyses of the activity and its linked copy outdated', async () => {
    db.workouts = [
      workout('a', 'plan-1'),
      { ...workout('b', 'plan-1'), isDuplicate: true, duplicateOf: 'a' },
      { ...workout('c', null), isDuplicate: true, duplicateOf: 'a' }
    ]

    await unlink('a')

    expect(markAnalysisOutdated.mock.calls).toEqual([
      ['a', ['COMPLETED']],
      ['b', ['COMPLETED']]
    ])
  })

  it.each([
    ['another', 'plan-0', 1],
    ['a first', null, 0],
    ['the same', 'plan-1', 0]
  ])('completing %s plan (before: %s) marks %i analyses outdated', async (_name, before, count) => {
    db.workouts = [workout('a', before)]

    await (completeHandler as any)({
      context: { params: { id: 'plan-1' } },
      body: { workoutId: 'a' }
    })

    expect(markAnalysisOutdated).toHaveBeenCalledTimes(count)
  })

  it('drops the comparison with the plan', async () => {
    db.workouts = [workout('a', 'plan-1')]

    await unlink('a')

    expect(prisma.planAdherence.deleteMany).toHaveBeenCalledWith({
      where: { workoutId: 'a', plannedWorkoutId: 'plan-1' }
    })
  })

  it('tells other open pages about the activity and its plan (CW-1441)', async () => {
    vi.mocked(publishActivityEvent).mockClear()
    db.workouts = [workout('a', 'plan-1')]
    const published = () =>
      vi.mocked(publishActivityEvent).mock.calls.map(([, event]) => event.entityId)

    await unlink('a')
    expect(published()).toEqual(['a', 'plan-1'])

    vi.mocked(publishActivityEvent).mockClear()
    await (linkHandler as any)({
      context: { params: { id: 'a' } },
      body: { plannedWorkoutId: 'plan-1' }
    })
    expect(published()).toEqual(['a', 'plan-1'])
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

  describe('with another copy of the activity', () => {
    const garmin = () => ({ ...workout('garmin', 'plan-1'), source: 'garmin', ...ride })
    const strava = () => ({ ...workout('strava', null), source: 'strava', ...ride })
    const ride = { type: 'Ride', durationSec: 3600 }
    const autoLinks: [string, (copy: any) => Promise<any>][] = [
      ['matching', (copy) => linkWorkoutToMatchingPlannedWorkout({ ...copy })],
      ['pairing', (copy) => linkWorkoutToPairedPlannedWorkout('user-1', copy.id, 'plan-1')]
    ]
    beforeEach(() => Object.assign(db.planned, ride))

    it.each(autoLinks)('%s leaves a copy that arrives after the unlink alone', async (_n, link) => {
      db.workouts = [garmin()]
      await unlink('garmin')
      db.workouts.push(strava())

      await link(db.workouts[1])

      expect(db.workouts[1].plannedWorkoutId).toBeNull()
      expect(db.planned.completed).toBe(false)
    })

    it.each(autoLinks)('%s leaves a copy from before the unlink alone', async (_n, link) => {
      db.workouts = [garmin(), strava()]
      await unlink('garmin')

      await link(db.workouts[1])

      expect(db.workouts[1].plannedWorkoutId).toBeNull()
      expect(db.planned.completed).toBe(false)
    })

    it.each([
      ['takes over', null, 'plan-1'],
      ['keeps its own plan before', 'plan-0', 'plan-0']
    ])('the visible copy %s the pairing of a hidden one', async (_n, own, expected) => {
      const hidden = { ...strava(), isDuplicate: true, duplicateOf: 'garmin' }
      db.workouts = [{ ...garmin(), plannedWorkoutId: own }, hidden]
      Object.assign(db.planned, { completed: false, completionStatus: 'PENDING' })

      await linkWorkoutToPairedPlannedWorkout('user-1', 'strava', 'plan-1')

      expect(db.workouts.map((w) => w.plannedWorkoutId)).toEqual([expected, null])
      expect(db.planned.completed).toBe(own === null)
    })

    it.each([true, false])('matching leaves a hidden copy alone (known: %s)', async (known) => {
      db.workouts = [
        { ...garmin(), plannedWorkoutId: 'plan-0' },
        { ...strava(), isDuplicate: true, duplicateOf: 'garmin' }
      ]
      Object.assign(db.planned, { completed: false, completionStatus: 'PENDING' })

      // Hidden while the match was looked for, if the caller does not know it yet.
      await linkWorkoutToMatchingPlannedWorkout({ ...db.workouts[1], isDuplicate: known })

      expect(db.workouts[1].plannedWorkoutId).toBeNull()
      expect(db.planned.completed).toBe(false)
    })

    it.each(autoLinks)('%s still links a different activity', async (_n, link) => {
      db.workouts = [garmin()]
      await unlink('garmin')
      db.workouts.push({ ...strava(), date: new Date('2026-03-28T18:00:00Z') })

      await link(db.workouts[1])

      expect(db.workouts[1].plannedWorkoutId).toBe('plan-1')
      expect(db.planned.completed).toBe(true)
    })
  })

  it('completing a plan with an activity lifts its unlink, also from merged copies', async () => {
    db.workouts = [
      workout('a', 'plan-1'),
      { ...workout('b', null), isDuplicate: true, duplicateOf: 'a' },
      { ...workout('other', null), autoLinkDisabledAt: new Date() }
    ]
    await unlink('a')

    await (completeHandler as any)({
      context: { params: { id: 'plan-1' } },
      body: { workoutId: 'a' }
    })

    expect(db.workouts[0]).toMatchObject({ plannedWorkoutId: 'plan-1', autoLinkDisabledAt: null })
    expect(db.workouts[1].autoLinkDisabledAt).toBeNull()
    expect(db.workouts[2].autoLinkDisabledAt).toBeInstanceOf(Date)
    expect(db.planned.completed).toBe(true)
  })

  it.each([
    ['lifts the unlink when the merged copy brings a link', 'plan-1'],
    ['keeps the unlink on both copies when neither has a link', null]
  ])('merging %s', async (_name, plannedWorkoutId) => {
    const autoLinkDisabledAt = new Date()
    db.workouts = [{ ...workout('a', null), autoLinkDisabledAt }, workout('b', plannedWorkoutId)]

    await (mergeHandler as any)({ body: { primaryWorkoutId: 'a', secondaryWorkoutId: 'b' } })

    const expected = plannedWorkoutId ? null : autoLinkDisabledAt
    expect(db.workouts[0]).toMatchObject({ plannedWorkoutId, autoLinkDisabledAt: expected })
    expect(db.workouts[1].autoLinkDisabledAt).toEqual(expected)
  })

  it('does not unlink a workout owned by someone else', async () => {
    db.workouts = [{ ...workout('a', 'plan-1'), userId: 'user-2' }]

    await expect(unlink('a')).rejects.toMatchObject({ statusCode: 404 })
    expect(db.planned.completed).toBe(true)
  })
})
