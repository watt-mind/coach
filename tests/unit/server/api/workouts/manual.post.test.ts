import { beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'
import { calculateWorkoutStress } from '../../../../../server/utils/calculate-workout-stress'
import { getUserTimezone } from '../../../../../server/utils/date'
import { editWorkout } from '../../../../../server/utils/services/workoutEditService'
import { isNutritionTrackingEnabled } from '../../../../../server/utils/nutrition/feature'

const workoutRepositoryMock = {
  create: vi.fn()
}

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})
vi.stubGlobal('workoutRepository', workoutRepositoryMock)

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    workout: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    plannedWorkout: {
      findFirst: vi.fn(),
      update: vi.fn()
    }
  }
}))

vi.mock('../../../../../server/utils/calculate-workout-stress', () => ({
  calculateWorkoutStress: vi.fn()
}))

vi.mock('../../../../../server/utils/nutrition/feature', () => ({
  isNutritionTrackingEnabled: vi.fn()
}))

vi.mock('../../../../../server/utils/services/metabolicService', () => ({
  metabolicService: {
    refreshFuelingPlanForWorkout: vi.fn()
  }
}))

vi.mock('../../../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'America/New_York')
}))

vi.mock('../../../../../server/utils/services/workoutEditService', () => ({
  editWorkout: vi.fn(async (_userId: string, saved: any, edit: any) => ({ ...saved, ...edit }))
}))

const { relinkCorrectedWorkout, followCorrectionOnShownActivity } = vi.hoisted(() => ({
  relinkCorrectedWorkout: vi.fn(),
  followCorrectionOnShownActivity: vi.fn()
}))
vi.mock('../../../../../server/utils/workout-relink', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  relinkCorrectedWorkout,
  followCorrectionOnShownActivity
}))

const getHandler = async () =>
  (await import('../../../../../server/api/workouts/manual.post')).default

const body = {
  title: 'Manual ride',
  date: '2026-07-28T08:00:00.000Z',
  durationSec: '3600',
  plannedWorkoutId: 'planned-1'
}

const planned = { id: 'planned-1', date: new Date('2026-07-28') }

describe('POST /api/workouts/manual', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.workout.findUnique).mockReset()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(isNutritionTrackingEnabled).mockResolvedValue(false)
  })

  it('replays the winner of a simultaneous client ID collision without triggering follow-up work', async () => {
    const clientId = crypto.randomUUID()
    const winner = { id: 'first' }
    vi.mocked(prisma.workout.findUnique)
      .mockResolvedValueOnce(null)
      .mockResolvedValue(winner as any)
    workoutRepositoryMock.create.mockRejectedValueOnce({ code: 'P2002' })
    const handler = await getHandler()
    const request = { context: {}, body: { ...body, plannedWorkoutId: null, clientId } } as any
    for (let i = 0; i < 2; i++)
      expect(await handler(request)).toEqual({ success: true, workout: winner })
    expect(workoutRepositoryMock.create).toHaveBeenCalledOnce()
    expect(workoutRepositoryMock.create.mock.calls[0]![0].externalId).toBe(
      'manual-client-' + clientId
    )
    expect(calculateWorkoutStress).not.toHaveBeenCalled()
  })
  it('rejects a foreign planned workout before creating or updating anything', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(null)

    await expect(handler({ context: {}, body } as any)).rejects.toMatchObject({
      message: 'Planned workout not found',
      statusCode: 404
    })

    expect(prisma.plannedWorkout.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'planned-1',
        userId: 'user-1'
      },
      select: { id: true, date: true }
    })
    expect(workoutRepositoryMock.create).not.toHaveBeenCalled()
    expect(prisma.plannedWorkout.update).not.toHaveBeenCalled()
  })

  it('refuses an activity on a future day', async () => {
    const handler = await getHandler()

    await expect(
      handler({ context: {}, body: { ...body, plannedWorkoutId: null, date: '2999-01-02' } } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepositoryMock.create).not.toHaveBeenCalled()
  })

  it('creates the workout and completes its plan in one call', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    workoutRepositoryMock.create.mockResolvedValue({
      id: 'workout-1',
      date: new Date(body.date)
    })
    vi.mocked(calculateWorkoutStress).mockResolvedValue({ ctl: 10, atl: 12 } as any)

    await expect(handler({ context: {}, body } as any)).resolves.toMatchObject({
      success: true,
      workout: { id: 'workout-1' }
    })

    expect(workoutRepositoryMock.create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ userId: 'user-1', plannedWorkoutId: 'planned-1' }),
      { completePlanned: true, checkPlan: expect.any(Function) }
    )
  })

  it('answers with the load that was estimated after the save', async () => {
    const saved = { id: 'workout-1', date: new Date(body.date), tss: null, tssEstimate: null }
    workoutRepositoryMock.create.mockResolvedValue({ ...saved })
    vi.mocked(calculateWorkoutStress).mockImplementationOnce(async () => {
      Object.assign(saved, { tss: 30, tssEstimate: 30 })
      return { ctl: 10, atl: 12 }
    })
    vi.mocked(prisma.workout.findUnique).mockImplementationOnce((async () => saved) as any)

    const request = { context: {}, body: { ...body, plannedWorkoutId: null } } as any
    expect((await (await getHandler())(request)).workout).toMatchObject({
      tss: 30,
      tssEstimate: 30,
      ctl: 10,
      atl: 12
    })
  })

  it('refuses to complete a plan of a future day', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue({
      id: 'planned-1',
      date: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000)
    } as any)

    await expect(handler({ context: {}, body } as any)).rejects.toMatchObject({
      statusCode: 400,
      message: 'A workout on a future day cannot be marked as done.'
    })
    expect(workoutRepositoryMock.create).not.toHaveBeenCalled()
  })

  it('refuses to complete the plan of another day, also one moved meanwhile', async () => {
    const handler = await getHandler()
    const otherDay = { ...planned, date: new Date('2026-07-27') }
    const refusal = { statusCode: 400, message: expect.stringContaining('same day') }
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValueOnce(otherDay as any)
    await expect(handler({ context: {}, body } as any)).rejects.toMatchObject(refusal)
    expect(workoutRepositoryMock.create).not.toHaveBeenCalled()

    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValueOnce(planned as any)
    workoutRepositoryMock.create.mockImplementationOnce(async (_data: any, options: any) =>
      options.checkPlan(otherDay)
    )
    await expect(handler({ context: {}, body } as any)).rejects.toMatchObject(refusal)
  })

  it.each([
    ['2026-07-29T01:00:00.000Z', true],
    ['2026-07-29', false],
    ['2026-07-30T12:00:00.000Z', false]
  ])('without a time zone, logs %s for the plan of 28 July: %s', async (date, isAccepted) => {
    vi.mocked(getUserTimezone).mockResolvedValueOnce('UTC')
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    workoutRepositoryMock.create.mockResolvedValue({ id: 'w', date: new Date(date) })
    const result = (await getHandler())({ context: {}, body: { ...body, date } } as any)
    if (isAccepted) await expect(result).resolves.toMatchObject({ success: true })
    else await expect(result).rejects.toMatchObject({ statusCode: 400 })
  })

  it('refuses another day of an athlete who has chosen UTC', async () => {
    vi.mocked(getUserTimezone).mockResolvedValueOnce('UTC')
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({ timezone: 'UTC' } as any)
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    const date = '2026-07-27T23:00:00.000Z'
    const result = (await getHandler())({ context: {}, body: { ...body, date } } as any)
    await expect(result).rejects.toMatchObject({ statusCode: 400 })
  })

  it('returns the saved workout when an entry is sent again', async () => {
    const handler = await getHandler()
    const saved = { id: 'workout-1', date: new Date(body.date) }
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    vi.mocked(prisma.workout.findUnique)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(saved as any)
    workoutRepositoryMock.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint'), { code: 'P2002' })
    )

    await expect(
      handler({ context: {}, body: { ...body, entryId: 'entry-1' } } as any)
    ).resolves.toMatchObject({ success: true, workout: { id: 'workout-1' } })
    expect(prisma.workout.findUnique).toHaveBeenLastCalledWith({
      where: {
        userId_source_externalId: {
          userId: 'user-1',
          source: 'manual',
          externalId: 'manual-entry-1'
        }
      }
    })
  })

  describe('an entry sent again with other values', () => {
    const saved = {
      id: 'workout-1',
      date: new Date(body.date),
      durationSec: 1800,
      tss: 20,
      tssEstimate: 20,
      rpe: 5,
      notes: null,
      source: 'manual'
    }
    const again = {
      ...body,
      plannedWorkoutId: null,
      entryId: 'entry-1',
      durationSec: 2700,
      rpe: 6,
      isCorrection: true
    }

    it('replaces the values of the saved workout', async () => {
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce(saved as any)
      const result = await (await getHandler())({ context: {}, body: again } as any)

      expect(result).toMatchObject({ success: true, workout: { durationSec: 2700 } })
      expect(workoutRepositoryMock.create).not.toHaveBeenCalled()
      const [, , edit, extra] = vi.mocked(editWorkout).mock.calls[0]!
      expect(edit).toMatchObject({ title: 'Manual ride', durationSec: 2700 })
      // The load was only our estimate
      expect(edit).not.toHaveProperty('tss')
      expect(extra).toEqual({ rpe: 6, sessionRpe: 270 })
    })

    it.each([
      [20, true],
      [undefined, false]
    ])('knows that a load of %s was entered: %s', async (tss, isLoadEntered) => {
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce(saved as any)
      await (
        await getHandler()
      )({ context: {}, body: { ...again, tss } } as any)
      expect(vi.mocked(editWorkout).mock.calls[0]![5]).toEqual({ isLoadEntered })
    })

    it.each([
      ['Felt  good', false],
      ['Felt bad', true]
    ])('dates the note anew only when its text changes: %s', async (notes, isDated) => {
      const stored = { ...saved, notes: 'Felt good' }
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce(stored as any)
      await (
        await getHandler()
      )({ context: {}, body: { ...again, notes } } as any)
      const extra = vi.mocked(editWorkout).mock.calls[0]![3]!
      expect(extra.notes).toBe(notes)
      expect('notesUpdatedAt' in extra).toBe(isDated)
    })

    it('does so when the first request is saved at the same moment', async () => {
      vi.mocked(prisma.workout.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...saved, tssEstimate: null } as any)
      workoutRepositoryMock.create.mockRejectedValueOnce({ code: 'P2002' })
      await (
        await getHandler()
      )({ context: {}, body: again } as any)

      // An entered load that the form no longer has is cleared
      expect(vi.mocked(editWorkout).mock.calls[0]![2]).toMatchObject({ tss: null })
    })

    it('refuses values that a new entry could not have either', async () => {
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce(saved as any)
      const request = { context: {}, body: { ...again, durationSec: -5 } } as any
      await expect((await getHandler())(request)).rejects.toMatchObject({ statusCode: 400 })
      expect(editWorkout).not.toHaveBeenCalled()
    })

    it.each([
      ['another plan', 'planned-1', 'planned-0', 'planned-1'],
      ['no plan', null, 'planned-0', null],
      ['the same plan', 'planned-1', 'planned-1', undefined],
      ['nothing about a plan', undefined, 'planned-0', undefined]
    ])('follows a correction that names %s', async (_name, named, linked, relinkedTo) => {
      vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce({
        ...saved,
        plannedWorkoutId: linked
      } as any)
      await (
        await getHandler()
      )({ context: {}, body: { ...again, plannedWorkoutId: named } } as any)

      expect(relinkCorrectedWorkout.mock.calls).toEqual(
        relinkedTo === undefined ? [] : [['user-1', 'workout-1', relinkedTo, expect.any(Function)]]
      )
    })

    it('unlinks the activity that shows a merged entry', async () => {
      vi.mocked(prisma.workout.findUnique)
        .mockResolvedValueOnce({ ...saved, isDuplicate: true, plannedWorkoutId: null } as any)
        .mockResolvedValue({ plannedWorkoutId: null } as any)
      const request = { context: {}, body: { ...again, plannedWorkoutId: null } } as any

      const result = await (await getHandler())(request)

      expect(followCorrectionOnShownActivity).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ id: 'workout-1', durationSec: 2700 })
      )
      expect(relinkCorrectedWorkout).toHaveBeenCalledWith(
        'user-1',
        'workout-1',
        null,
        expect.any(Function)
      )
      expect(result.workout.plannedWorkoutId).toBeNull()
    })

    it('changes nothing without the word of the client', async () => {
      vi.mocked(prisma.workout.findUnique).mockResolvedValueOnce(saved as any)
      const request = { context: {}, body: { ...again, isCorrection: undefined } } as any
      expect(await (await getHandler())(request)).toEqual({ success: true, workout: saved })
      expect(editWorkout).not.toHaveBeenCalled()
    })
  })

  it('saves two entries without an id as two workouts', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    workoutRepositoryMock.create.mockResolvedValue({ id: 'w', date: new Date(body.date) })

    await Promise.all([1, 2].map(() => handler({ context: {}, body } as any)))

    const [first, second] = workoutRepositoryMock.create.mock.calls.map(([data]) => data.externalId)
    expect(first).not.toBe(second)
  })

  it.each([
    { entryId: 'a b' },
    { entryId: 5 },
    { durationSec: -60 },
    { distanceMeters: -5000 },
    { tss: -50 },
    { tss: 'abc' },
    { rpe: 15 },
    { rpe: 'hard' },
    { rpe: -1 },
    { date: 'nope' }
  ])('refuses %o without saving anything', async (entry) => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)

    await expect(
      handler({ context: {}, body: { ...body, ...entry } } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepositoryMock.create).not.toHaveBeenCalled()
  })

  it.each([
    [7.5, 7],
    [0, null],
    [10, 10]
  ])('takes an RPE of %s as %s', async (rpe, stored) => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    workoutRepositoryMock.create.mockResolvedValue({ id: 'w', date: new Date(body.date) })

    await handler({ context: {}, body: { ...body, rpe, tss: 0 } } as any)

    expect(workoutRepositoryMock.create.mock.calls[0]![0]).toMatchObject({ rpe: stored, tss: 0 })
  })

  it('saves notes as notes, not as the description', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    workoutRepositoryMock.create.mockResolvedValue({ id: 'workout-1', date: new Date(body.date) })

    await handler({ context: {}, body: { ...body, notes: 'Felt good' } } as any)

    expect(workoutRepositoryMock.create.mock.calls[0]![0]).toMatchObject({
      description: null,
      notes: 'Felt good',
      notesUpdatedAt: expect.any(Date)
    })
  })

  it.each([
    ['a calendar day at local noon', '2026-12-23', '2026-12-23T17:00:00.000Z'],
    ['a date-time unchanged', '2026-12-23T00:00:00.000Z', '2026-12-23T00:00:00.000Z'],
    ['a time with an offset unchanged', '2026-01-02T00:15:00+01:00', '2026-01-01T23:15:00.000Z'],
    ['a time without offset as local', '2026-01-02T00:15:00', '2026-01-02T05:15:00.000Z'],
    ['microseconds without offset', '2026-01-02T00:15:00.123456', '2026-01-02T05:15:00.123Z']
  ])('stores %s', async (_name, date, stored) => {
    const handler = await getHandler()
    workoutRepositoryMock.create.mockResolvedValue({ id: 'workout-1', date: new Date(stored) })

    await handler({ context: {}, body: { ...body, date, plannedWorkoutId: undefined } } as any)

    expect(workoutRepositoryMock.create.mock.calls[0]![0].date).toEqual(new Date(stored))
  })

  it('stores the session RPE load of the entered effort and duration', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    workoutRepositoryMock.create.mockResolvedValue({ id: 'workout-1', date: new Date(body.date) })

    await handler({ context: {}, body: { ...body, durationSec: 2700, rpe: 8 } } as any)

    expect(workoutRepositoryMock.create.mock.calls[0]![0].sessionRpe).toBe(360)
  })

  it.each([
    [0, 0],
    ['', null]
  ])('stores an entered load of %j as %j', async (tss, stored) => {
    const handler = await getHandler()
    vi.mocked(prisma.plannedWorkout.findFirst).mockResolvedValue(planned as any)
    workoutRepositoryMock.create.mockResolvedValue({ id: 'workout-1', date: new Date(body.date) })

    await handler({ context: {}, body: { ...body, tss } } as any)

    expect(workoutRepositoryMock.create.mock.calls[0]![0].tss).toBe(stored)
  })

  it.each([
    ['a negative duration', { durationSec: -60 }],
    ['a negative distance', { distanceMeters: -4 }],
    ['an impossible speed', { type: 'Run', durationSec: 60, distanceMeters: 10000 }],
    ['an unreadable date', { date: 'yesterday' }],
    ['a day to come', { date: '2999-01-01' }]
  ])('refuses %s', async (_name, extra) => {
    const handler = await getHandler()

    await expect(
      handler({ context: {}, body: { ...body, plannedWorkoutId: undefined, ...extra } } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(workoutRepositoryMock.create).not.toHaveBeenCalled()
  })
})
