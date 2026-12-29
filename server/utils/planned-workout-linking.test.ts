import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  findMatchingPlannedWorkoutForWorkout,
  completeLinkedPlan,
  linkWorkoutToMatchingPlannedWorkout,
  linkWorkoutToPlannedWorkout,
  linkWorkoutToPairedPlannedWorkout,
  assertSameDayAsPlan,
  unlinkMovedWorkout
} from './planned-workout-linking'
import { prisma } from './db'
import { NOT_NOTE_WHERE } from './planned-sessions'
import { publishActivityEvent } from './activity-realtime'
import { USER_LOCK_TRANSACTION } from './user-lock'

vi.mock('./db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn()
    },
    plannedWorkout: {
      findMany: vi.fn()
    },
    workout: { findFirst: vi.fn(), findMany: vi.fn() },
    $transaction: vi.fn()
  }
}))

vi.mock('./activity-realtime', () => ({
  publishActivityEvent: vi.fn()
}))

const workout = {
  id: 'workout-1',
  userId: 'user-1',
  date: new Date('2026-04-17T05:41:08.000Z'),
  type: 'Run',
  durationSec: 2602,
  plannedWorkoutId: null
}

describe('planned workout linking', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.user.findUnique).mockResolvedValue({ timezone: 'Europe/Budapest' } as any)
  })

  it.each([
    ['WheelchairPushRun', 'Wheelchair'],
    ['Wheelchair Push Walk', 'Wheelchair'],
    ['HandCycling', 'Handcycle'],
    ['Handcycle', 'Hand Bike']
  ])('links %s only to the matching adaptive plan %s', async (type, planned) => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue(
      ['Run', 'Walk', 'Ride', planned].map((sport) => ({
        id: sport,
        type: sport,
        completed: false,
        durationSec: 2602
      })) as any
    )
    const match = await findMatchingPlannedWorkoutForWorkout({
      ...workout,
      type,
      autoLinkDisabledAt: null
    })
    expect(match?.id).toBe(planned)
  })

  describe('after an edit of the date', () => {
    const from = new Date('2026-04-17T05:41:08Z')
    const day = (date: string, category = 'WORKOUT') => ({
      id: 'plan-1',
      date: new Date(`${date}T00:00:00Z`),
      category
    })

    async function move(
      to: string,
      plan: object,
      {
        rawJson = null as object | null,
        rawJsonBefore = undefined as object | undefined,
        legs = 0,
        start = from,
        timezone = 'Europe/Budapest'
      }
    ) {
      const tx = {
        $queryRaw: vi.fn(async () => []),
        workout: {
          findFirst: vi.fn(async () => ({
            ...workout,
            date: new Date(to),
            duplicateOf: null,
            rawJson,
            plannedWorkout: plan
          })),
          findMany: vi.fn(async () => []),
          count: vi.fn(async () => legs),
          update: vi.fn(),
          updateMany: vi.fn()
        },
        plannedWorkout: { update: vi.fn() },
        planAdherence: { deleteMany: vi.fn() }
      }
      const unlinked = await unlinkMovedWorkout(
        tx as any,
        'user-1',
        'workout-1',
        start,
        timezone,
        rawJsonBefore
      )
      return { tx, unlinked }
    }

    it('plans the session again that the recording was moved away from', async () => {
      const { tx, unlinked } = await move('2026-04-19T05:41:08Z', day('2026-04-17'), {})
      expect(unlinked).toBe('plan-1')
      expect(tx.workout.update).toHaveBeenCalledWith({
        where: { id: 'workout-1' },
        data: { plannedWorkoutId: null, autoLinkDisabledAt: expect.any(Date) }
      })
      expect(tx.plannedWorkout.update).toHaveBeenCalledWith({
        where: { id: 'plan-1' },
        data: { completed: false, completionStatus: 'PENDING' }
      })
      expect(tx.planAdherence.deleteMany).toHaveBeenCalled()
    })

    it.each([
      // 23:41 and 00:06 in Budapest
      ['stays on the local day', '2026-04-17T21:41:00Z', day('2026-04-17'), {}],
      ['was linked across days before', '2026-04-19T05:41:08Z', day('2026-04-16'), {}],
      ['is a leg after midnight', '2026-04-17T22:06:00Z', day('2026-04-17'), { legs: 1 }],
      [
        // From 23:50 to 00:10 in New York, at the end of a day of 23 hours
        'is a leg after midnight of a day when the clocks changed',
        '2026-03-09T04:10:00Z',
        day('2026-03-08'),
        { legs: 1, start: new Date('2026-03-09T03:50:00Z'), timezone: 'America/New_York' }
      ],
      [
        'is a race on the day of its venue',
        '2026-04-17T05:50:00Z',
        day('2026-04-16', 'RACE_A'),
        { rawJson: { start_date_local: '2026-04-16T19:41:08' } }
      ],
      [
        // 16:00 in Honolulu, first imported as if the venue were in UTC
        'is a race whose venue time zone the provider corrected',
        '2026-04-17T02:00:00Z',
        day('2026-04-16', 'RACE_A'),
        {
          start: new Date('2026-04-16T16:00:00Z'),
          rawJsonBefore: { startTimeOffsetInSeconds: 0 },
          rawJson: { startTimeOffsetInSeconds: -36000 }
        }
      ]
    ])('keeps the link when it %s', async (_name, to, plan, options) => {
      const { tx, unlinked } = await move(to, plan, options)
      expect(unlinked).toBeNull()
      expect(tx.workout.update).not.toHaveBeenCalled()
    })
  })

  it.each([
    ['Swimming', 'Swim'],
    ['Cycling', 'Ride'],
    ['Running', 'Run']
  ])('matches a FIT %s leg with the %s plan on a multisport day', async (type, planType) => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue(
      ['Swim', 'Ride', 'Run'].map((sport) => ({ id: sport, type: sport, durationSec: 2400 })) as any
    )
    const match = await findMatchingPlannedWorkoutForWorkout({
      ...workout,
      type,
      autoLinkDisabledAt: null
    })
    expect(match?.id).toBe(planType)
  })

  it.each([
    ['a ten minute warm-up', { durationSec: 600 }, {}, false],
    ['the race', { durationSec: 6900 }, {}, true],
    ['a race far faster than guessed', { durationSec: 3000, distanceMeters: 10000 }, {}, true],
    ['an abandoned race', { durationSec: 2700, distanceMeters: 4000 }, {}, true],
    ['a race with a wrong planned time', { durationSec: 2700 }, { distanceMeters: null }, true],
    [
      'a short race at its start time',
      { durationSec: 1200, date: new Date('2026-04-17T06:03:00Z') },
      { startTime: '08:00' },
      true
    ],
    ['a short jog', { durationSec: 600, distanceMeters: 1500 }, {}, false],
    ['a warm-up without a planned time', { durationSec: 600 }, { durationSec: null }, true],
    ['a warm-up for a training run', { durationSec: 600 }, { category: 'WORKOUT' }, true]
  ])('matches %s with the plan of the day: %#', async (_name, recorded, planned, matches) => {
    vi.mocked(prisma.workout.findMany).mockResolvedValue([])
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'race',
        type: 'Run',
        category: 'RACE_A',
        durationSec: 7200,
        distanceMeters: 10000,
        startTime: '08:00',
        date: new Date('2026-04-17T00:00:00Z'),
        completed: false,
        ...planned
      }
    ] as any)
    const match = await findMatchingPlannedWorkoutForWorkout({
      ...workout,
      autoLinkDisabledAt: null,
      ...recorded
    })
    expect(match?.id ?? null).toBe(matches ? 'race' : null)
  })

  it.each([
    ['morning', '2026-04-16T22:04:00Z', 3600],
    ['evening', '2026-04-17T09:00:00Z', 3900]
  ] as const)(
    'links the %s ride by local start even when the other duration is closer',
    async (expected, instant, durationSec) => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({ timezone: 'Asia/Tokyo' } as any)
      const date = new Date('2026-04-17T00:00:00Z')
      const plans = [
        {
          id: 'evening',
          date,
          type: 'Ride',
          startTime: '18:00',
          durationSec: 3600,
          completed: false,
          completionStatus: 'PENDING'
        },
        {
          id: 'morning',
          date,
          type: 'Ride',
          startTime: '07:00',
          durationSec: 3900,
          completed: true,
          completionStatus: 'COMPLETED'
        }
      ]
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
        plans.filter(
          (plan) =>
            plan.date.getTime() === where.date.getTime() &&
            (where.completed === undefined || plan.completed === where.completed)
        )) as any)
      const ride = {
        ...workout,
        autoLinkDisabledAt: null,
        date: new Date(instant),
        type: 'Cycling',
        durationSec
      }
      const tx = {
        $queryRaw: vi.fn(),
        workout: {
          findFirst: vi.fn().mockResolvedValue(ride),
          updateMany: vi.fn().mockResolvedValue({ count: 1 })
        },
        plannedWorkout: {
          updateMany: vi.fn(async ({ where }: any) => ({
            count: plans.filter(
              (plan) => plan.id === where.id && plan.completed === where.completed
            ).length
          }))
        },
        planAdherence: { deleteMany: vi.fn() }
      }
      vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))
      expect(await linkWorkoutToMatchingPlannedWorkout(ride)).toEqual({
        linked: true,
        plannedWorkoutId: expected
      })
      if (expected === 'morning') {
        expect(tx.plannedWorkout.updateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ completedManually: true })
          })
        )
      }
      expect(tx.workout.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { plannedWorkoutId: expected } })
      )
    }
  )

  const evening = {
    id: 'evening',
    date: new Date('2026-04-17T00:00:00Z'),
    type: 'Ride',
    startTime: '18:00',
    durationSec: 3600,
    completed: true,
    completionStatus: 'COMPLETED'
  }
  const rideAt = (hour: number, durationSec: number) => ({
    ...workout,
    autoLinkDisabledAt: null,
    date: new Date(Date.UTC(2026, 3, 17, hour - 2)),
    type: 'Ride',
    durationSec
  })

  it.each([
    [8, 900, false],
    [8, 3600, false],
    [18, 900, false],
    [8, 900, true]
  ] as const)(
    'keeps the completed session available after a ride at %i lasting %i seconds (open alternative: %s)',
    async (hour, duration, another) => {
      const plans = another
        ? [
            evening,
            {
              ...evening,
              id: 'open',
              completed: false,
              completionStatus: 'PENDING',
              startTime: '11:00'
            }
          ]
        : [evening]
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue(plans as any)
      const unrelated = await findMatchingPlannedWorkoutForWorkout(rideAt(hour, duration))
      if (another) expect(unrelated?.id).toBe('open')
      else expect(unrelated).toBeNull()
      expect(await findMatchingPlannedWorkoutForWorkout(rideAt(19, 3200))).toMatchObject({
        id: 'evening'
      })
    }
  )

  describe('open and hand-completed rides on the same day', () => {
    const plan = (
      id: string,
      minutes: number | null,
      startTime: string | null,
      completed = false
    ) => ({
      ...evening,
      id,
      durationSec: minutes === null ? null : minutes * 60,
      startTime,
      completed,
      completionStatus: completed ? 'COMPLETED' : 'PENDING'
    })
    const morning = plan('done', 60, '07:00', true)
    const open = plan('open', 60, '18:00')
    const match = async (time: string, minutes: number, ...plans: ReturnType<typeof plan>[]) => {
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue(plans as any)
      const ride = { ...rideAt(7, minutes * 60), date: new Date(`2026-04-17T${time}:00+02:00`) }
      return (await findMatchingPlannedWorkoutForWorkout(ride))?.id ?? null
    }

    it('does not impose a duration limit on the open plan', async () => {
      expect(await match('12:00', 60, plan('done', 30, null, true), plan('open', 90, null))).toBe(
        'open'
      )
    })
    it('matches an open plan even if neither start is close', async () => {
      expect(await match('12:00', 60, morning, open)).toBe('open')
    })
    it('keeps an open plan without a duration eligible', async () => {
      expect(await match('12:00', 60, plan('done', 30, null, true), plan('open', null, null))).toBe(
        'open'
      )
    })
    it('prefers the open plan even when a completed duration is closer', async () => {
      expect(await match('12:00', 55, plan('done', 60, null, true), plan('open', 90, null))).toBe(
        'open'
      )
    })
    it('ranks open plans by duration before start time', async () => {
      expect(
        await match('07:30', 120, plan('short', 60, '07:00'), plan('long', 120, '17:00'))
      ).toBe('long')
    })
    it('uses start times to break a near tie between open durations', async () => {
      expect(await match('07:30', 60, open, plan('early', 62, '07:00'))).toBe('early')
    })
    it('rejects a short commute when only a completed evening session remains', async () => {
      expect(await match('08:00', 15, evening)).toBeNull()
    })
    it('recognizes the morning recording only when all open plans are over three hours away', async () => {
      expect(await match('07:05', 60, morning, open)).toBe('done')
      expect(await match('07:05', 60, morning, open, plan('near', 65, '10:05'))).toBe('near')
      expect(await match('07:05', 60, morning, open, plan('untimed', 90, null))).toBe('open')
      expect(await match('07:05', 60, plan('done', 60, null, true), open)).toBe('open')
    })
    it('applies the one hour and 30 percent limits inclusively', async () => {
      expect(await match('08:00', 42, morning, open)).toBe('done')
      expect(await match('08:01', 60, morning, open)).toBe('open')
      expect(await match('07:05', 41, morning, open)).toBe('open')
    })
  })

  it('uses duration alone when only one plan has a start time', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { ...evening, completed: false },
      { ...evening, id: 'untimed', startTime: null, durationSec: 4200, completed: false }
    ] as any)
    expect(await findMatchingPlannedWorkoutForWorkout(rideAt(17, 3600))).toMatchObject({
      id: 'evening'
    })
  })

  it('prefers an open plan when the differences are only a minute apart', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      evening,
      { ...evening, id: 'open', durationSec: 3660, completed: false, completionStatus: 'PENDING' }
    ] as any)
    expect(await findMatchingPlannedWorkoutForWorkout(rideAt(18, 3600))).toMatchObject({
      id: 'open'
    })
  })

  function matchesWithRecording(where: any, completed: boolean): boolean {
    if (where.completed !== undefined && where.completed !== completed) return false
    if (where.completedWorkouts?.none?.isDuplicate === false) return false
    return !where.OR || where.OR.some((branch: any) => matchesWithRecording(branch, completed))
  }

  it('links a reopened and rescheduled plan even with an older visible recording', async () => {
    const plan = { ...evening, completed: false, completionStatus: 'PENDING' }
    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
      matchesWithRecording(where, false) ? [plan] : []) as any)
    const ride = rideAt(18, 3600)
    const tx = {
      $queryRaw: vi.fn(),
      workout: {
        findFirst: vi.fn().mockResolvedValue(ride),
        updateMany: vi.fn().mockResolvedValue({ count: 1 })
      },
      plannedWorkout: {
        updateMany: vi.fn(async ({ where }: any) => ({
          count: matchesWithRecording(where, false) ? 1 : 0
        }))
      },
      planAdherence: { deleteMany: vi.fn() }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))
    expect(await linkWorkoutToMatchingPlannedWorkout(ride)).toEqual({
      linked: true,
      plannedWorkoutId: plan.id
    })
    expect(tx.workout.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { plannedWorkoutId: plan.id } })
    )
  })

  it('leaves completed plans with visible recordings out even if their status is pending', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
      matchesWithRecording(where, true)
        ? [
            {
              id: 'taken',
              type: 'Run',
              durationSec: 2602,
              completed: true,
              completionStatus: 'PENDING'
            }
          ]
        : []) as any)
    expect(
      await findMatchingPlannedWorkoutForWorkout({ ...workout, autoLinkDisabledAt: null })
    ).toBeNull()
  })

  it('does not propose a new plan for an activity that already has one', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { id: 'other', type: 'Run' }
    ] as any)
    expect(
      await findMatchingPlannedWorkoutForWorkout({
        ...workout,
        autoLinkDisabledAt: null,
        plannedWorkoutId: 'manual'
      })
    ).toBeNull()
  })

  it('matches a Strava workout to the planned workout on the athlete local day', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-1',
        title: 'Konnyu futas',
        type: 'Run',
        durationSec: 2400,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const result = await findMatchingPlannedWorkoutForWorkout(workout as any)

    expect(result?.id).toBe('planned-1')
    expect(prisma.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          date: new Date('2026-04-17T00:00:00.000Z'),
          OR: [
            { completed: false },
            { completed: true, completedWorkouts: { none: { isDuplicate: false } } }
          ],
          completionStatus: { not: 'SKIPPED' }
        })
      })
    )
  })

  it('links the workout and marks the planned workout completed in one transaction', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-1',
        title: 'Konnyu futas',
        type: 'Run',
        durationSec: 2400,
        startTime: '07:00',
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const tx = {
      $queryRaw: vi.fn(),
      planAdherence: { deleteMany: vi.fn() },
      workout: {
        findFirst: vi.fn().mockResolvedValue({ plannedWorkoutId: null }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 })
      },
      plannedWorkout: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 })
      }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

    const result = await linkWorkoutToMatchingPlannedWorkout(workout as any)

    expect(result).toEqual({ linked: true, plannedWorkoutId: 'planned-1' })
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      ...USER_LOCK_TRANSACTION,
      isolationLevel: 'Serializable'
    })
    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'planned-1',
        userId: 'user-1',
        date: new Date('2026-04-17T00:00:00Z'),
        type: 'Run',
        durationSec: 2400,
        startTime: '07:00',
        ...NOT_NOTE_WHERE,
        completed: false,
        completionStatus: { not: 'SKIPPED' }
      },
      data: {
        completed: true,
        completionStatus: 'COMPLETED'
      }
    })
    expect(tx.workout.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'workout-1',
        userId: 'user-1',
        date: workout.date,
        plannedWorkoutId: null,
        autoLinkDisabledAt: null,
        isDuplicate: false
      },
      data: {
        plannedWorkoutId: 'planned-1'
      }
    })
    expect(publishActivityEvent).toHaveBeenCalledTimes(2)
  })

  it('rejects a lone incompatible Run plan for a Ride workout', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-run',
        title: 'Morning run',
        type: 'Run',
        durationSec: 2400,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const rideWorkout = { ...workout, type: 'Ride' }
    const result = await findMatchingPlannedWorkoutForWorkout(rideWorkout as any)

    expect(result).toBeNull()
  })

  it('rejects a lone incompatible Ride plan for a Run workout', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-ride',
        title: 'Evening ride',
        type: 'Ride',
        durationSec: 3600,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const result = await findMatchingPlannedWorkoutForWorkout(workout as any)

    expect(result).toBeNull()
  })

  it('does not write or emit events when linking a lone incompatible candidate', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-run',
        title: 'Morning run',
        type: 'Run',
        durationSec: 2400,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const rideWorkout = { ...workout, type: 'Ride' }
    const result = await linkWorkoutToMatchingPlannedWorkout(rideWorkout as any)

    expect(result).toEqual({ linked: false, reason: 'no_match' })
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(publishActivityEvent).not.toHaveBeenCalled()
  })

  it('leaves the Run plan available after rejecting a Ride, then matches a subsequent Run', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-run',
        title: 'Morning run',
        type: 'Run',
        durationSec: 2400,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const rideWorkout = { ...workout, type: 'Ride' }
    expect(await findMatchingPlannedWorkoutForWorkout(rideWorkout as any)).toBeNull()

    const runResult = await findMatchingPlannedWorkoutForWorkout(workout as any)
    expect(runResult?.id).toBe('planned-run')
  })

  it('matches a lone candidate case-insensitively', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-1',
        title: 'Konnyu futas',
        type: 'RUN',
        durationSec: 2400,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const lowerRun = { ...workout, type: 'rUn' }
    const result = await findMatchingPlannedWorkoutForWorkout(lowerRun as any)

    expect(result?.id).toBe('planned-1')
  })

  it('matches lone ride/run subtype families', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-ride',
        title: 'Endurance ride',
        type: 'Ride',
        durationSec: 3600,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const virtualRide = { ...workout, type: 'VirtualRide' }
    expect((await findMatchingPlannedWorkoutForWorkout(virtualRide as any))?.id).toBe(
      'planned-ride'
    )

    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-run',
        title: 'Trail run',
        type: 'TrailRun',
        durationSec: 2400,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const runWorkout = { ...workout, type: 'Run' }
    expect((await findMatchingPlannedWorkoutForWorkout(runWorkout as any))?.id).toBe('planned-run')
  })

  it('keeps compatible-type filtering and closest-duration selection with multiple candidates', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-ride',
        title: 'Evening ride',
        type: 'Ride',
        durationSec: 2600,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      },
      {
        id: 'planned-run-near',
        title: 'Tempo run',
        type: 'Run',
        durationSec: 2500,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      },
      {
        id: 'planned-run-far',
        title: 'Long run',
        type: 'Run',
        durationSec: 5000,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const result = await findMatchingPlannedWorkoutForWorkout(workout as any)

    expect(result?.id).toBe('planned-run-near')
  })

  it('returns null when multiple candidates share no compatible sport', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      {
        id: 'planned-ride-1',
        title: 'Evening ride',
        type: 'Ride',
        durationSec: 2600,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      },
      {
        id: 'planned-ride-2',
        title: 'Morning ride',
        type: 'VirtualRide',
        durationSec: 2600,
        date: new Date('2026-04-17T00:00:00.000Z'),
        completed: false,
        completionStatus: 'PENDING'
      }
    ] as any)

    const result = await findMatchingPlannedWorkoutForWorkout(workout as any)

    expect(result).toBeNull()
  })

  it('returns already_linked without querying when the workout is already linked', async () => {
    const alreadyLinked = { ...workout, plannedWorkoutId: 'planned-1' }
    const result = await linkWorkoutToMatchingPlannedWorkout(alreadyLinked as any)

    expect(result).toEqual({ linked: false, reason: 'already_linked' })
    expect(prisma.plannedWorkout.findMany).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
    expect(publishActivityEvent).not.toHaveBeenCalled()
  })

  const runPlan = {
    id: 'planned-1',
    title: 'Run',
    type: 'Run',
    durationSec: 2400,
    date: new Date('2026-04-17T00:00:00.000Z'),
    completed: false,
    completionStatus: 'PENDING'
  }

  it('does not pair a run with a coach note carrying the same sport', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
      { ...runPlan, category: 'Note' }
    ] as any)
    expect(
      await findMatchingPlannedWorkoutForWorkout({ ...workout, autoLinkDisabledAt: null })
    ).toBeNull()
  })

  it('does not match an activity the athlete unlinked', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([runPlan] as any)

    const result = await linkWorkoutToMatchingPlannedWorkout({
      ...workout,
      autoLinkDisabledAt: new Date()
    } as any)

    expect(result).toEqual({ linked: false, reason: 'no_match' })
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it.each([
    'plan moved',
    'plan got another sport',
    'activity moved',
    'plan taken',
    'completed plan taken',
    'activity linked'
  ])(
    'leaves both records alone if the match is stale inside the transaction (%s)',
    async (change) => {
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([
        { ...runPlan, completed: change === 'completed plan taken' }
      ] as any)
      const tomorrow = new Date('2026-04-18T00:00:00Z')
      const activity = {
        ...workout,
        date: change === 'activity moved' ? tomorrow : workout.date,
        plannedWorkoutId: change === 'activity linked' ? 'chosen' : null
      }
      const planDate = change === 'plan moved' ? tomorrow : runPlan.date
      const tx = {
        $queryRaw: vi.fn(),
        workout: {
          findFirst: vi.fn(async ({ where }: any) =>
            where.date && where.date.getTime() !== activity.date.getTime() ? null : activity
          ),
          updateMany: vi.fn().mockResolvedValue({ count: 1 })
        },
        plannedWorkout: {
          updateMany: vi.fn(async ({ where }: any) => {
            const moved = where.date && where.date.getTime() !== planDate.getTime()
            const taken =
              (change === 'plan taken' && where.completed === false) ||
              (change === 'completed plan taken' &&
                where.completedWorkouts?.none?.isDuplicate === false)
            const isOther = change === 'plan got another sport' && where.type === 'Run'
            return { count: moved || taken || isOther ? 0 : 1 }
          })
        },
        planAdherence: { deleteMany: vi.fn() }
      }
      vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))
      const result = await linkWorkoutToMatchingPlannedWorkout({
        ...workout,
        autoLinkDisabledAt: null
      })
      expect(result).toMatchObject({ linked: false, reason: 'stale_match' })
      expect(tx.workout.updateMany).not.toHaveBeenCalled()
      expect(tx.planAdherence.deleteMany).not.toHaveBeenCalled()
      expect(publishActivityEvent).not.toHaveBeenCalled()
    }
  )

  it.each([true, false])(
    'looks for a second free plan once after a simultaneous link (free: %s)',
    async (free) => {
      const second = { ...runPlan, id: 'second' }
      const find = vi
        .mocked(prisma.plannedWorkout.findMany)
        .mockResolvedValueOnce([runPlan] as any)
        .mockResolvedValue([second] as any)
      const tx = {
        $queryRaw: vi.fn(),
        workout: {
          findFirst: vi.fn().mockResolvedValue(workout),
          updateMany: vi.fn().mockResolvedValue({ count: 1 })
        },
        plannedWorkout: {
          updateMany: vi
            .fn()
            .mockResolvedValueOnce({ count: 0 })
            .mockResolvedValue({ count: free ? 1 : 0 })
        },
        planAdherence: { deleteMany: vi.fn() }
      }
      vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))
      const result = await linkWorkoutToMatchingPlannedWorkout({
        ...workout,
        autoLinkDisabledAt: null
      })
      expect(find).toHaveBeenCalledTimes(2)
      expect(result).toEqual(
        free
          ? { linked: true, plannedWorkoutId: 'second' }
          : { linked: false, reason: 'stale_match', plannedWorkoutId: 'second' }
      )
      expect(tx.workout.updateMany).toHaveBeenCalledTimes(free ? 1 : 0)
      expect(publishActivityEvent).toHaveBeenCalledTimes(free ? 2 : 0)
    }
  )

  it.each([
    ['sport', { type: 'Ride' }],
    ['duration', { durationSec: 60 }]
  ])('matches again after an edit of the %s before the transaction', async (_name, edit) => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([runPlan] as any)
    const saved: any = { ...workout, plannedWorkoutId: null, autoLinkDisabledAt: null, ...edit }
    const find = vi.fn(async ({ where }: any) =>
      Object.keys(edit).every((key) => !(key in where) || where[key] === saved[key]) ? saved : null
    )
    // The search for copies finds none.
    vi.mocked(prisma.workout.findFirst).mockImplementation(((args: any) =>
      args.select.duplicateOf ? null : saved) as any)
    const tx = {
      $queryRaw: vi.fn(),
      workout: { findFirst: find, updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      plannedWorkout: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      planAdherence: { deleteMany: vi.fn() }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

    const result = await linkWorkoutToMatchingPlannedWorkout({
      ...workout,
      autoLinkDisabledAt: null
    })

    // A ride does not complete the run; a run of another length still does.
    expect(result.linked).toBe(!('type' in edit))
    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledTimes('type' in edit ? 0 : 1)
    vi.mocked(prisma.workout.findFirst).mockReset()
  })

  it('lets an unlink that lands before the transaction win', async () => {
    vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([runPlan] as any)
    const tx = {
      $queryRaw: vi.fn(),
      planAdherence: { deleteMany: vi.fn() },
      workout: {
        findFirst: vi
          .fn()
          .mockResolvedValue({ plannedWorkoutId: null, autoLinkDisabledAt: new Date() }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 })
      },
      plannedWorkout: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

    const result = await linkWorkoutToMatchingPlannedWorkout(workout as any)

    expect(result).toMatchObject({ linked: false, reason: 'stale_match' })
    expect(tx.plannedWorkout.updateMany).not.toHaveBeenCalled()
    expect(tx.workout.updateMany).not.toHaveBeenCalled()
  })

  it.each([
    ['links', 1],
    ['leaves an unlinked activity and its plan alone', 0]
  ])('provider pairing %s', async (_name, count) => {
    const tx = {
      $queryRaw: vi.fn(),
      planAdherence: { deleteMany: vi.fn() },
      workout: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count })
      },
      plannedWorkout: {
        findUnique: vi.fn().mockResolvedValue({ completionStatus: 'PENDING' }),
        updateMany: vi.fn()
      }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

    await linkWorkoutToPairedPlannedWorkout('user-1', 'workout-1', 'planned-1')

    expect(tx.workout.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'workout-1',
        userId: 'user-1',
        autoLinkDisabledAt: null,
        isDuplicate: false,
        NOT: { manuallyEditedFields: { has: 'plannedWorkoutId' } }
      },
      data: { plannedWorkoutId: 'planned-1' }
    })
    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledTimes(count)
    expect(vi.mocked(publishActivityEvent).mock.calls.map(([, event]) => event.entityId)).toEqual(
      count ? ['workout-1', 'planned-1'] : []
    )
  })

  it.each([
    ['another plan', 'planned-0', ['planned-1', 'planned-0']],
    ['the same plan', 'planned-1', ['planned-1']]
  ])(
    'provider pairing after %s reopens only a plan left behind',
    async (_name, before, updated) => {
      const tx = {
        $queryRaw: vi.fn(),
        planAdherence: { deleteMany: vi.fn() },
        workout: {
          findFirst: vi
            .fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValue({ plannedWorkoutId: before }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          count: vi.fn().mockResolvedValue(0)
        },
        plannedWorkout: {
          findUnique: vi.fn().mockResolvedValue({ completionStatus: 'PENDING' }),
          updateMany: vi.fn(),
          update: vi.fn()
        }
      }
      vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

      await linkWorkoutToPairedPlannedWorkout('user-1', 'workout-1', 'planned-1')

      const { update, updateMany } = tx.plannedWorkout
      expect(
        [...updateMany.mock.calls, ...update.mock.calls].map(([call]) => call.where.id)
      ).toEqual(updated)
    }
  )

  it('provider pairing leaves a skipped plan and the activity alone', async () => {
    const tx = {
      $queryRaw: vi.fn(),
      planAdherence: { deleteMany: vi.fn() },
      workout: { findFirst: vi.fn().mockResolvedValue(null), updateMany: vi.fn() },
      plannedWorkout: {
        findUnique: vi.fn().mockResolvedValue({ completionStatus: 'SKIPPED' }),
        updateMany: vi.fn(),
        update: vi.fn()
      }
    }
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))

    await linkWorkoutToPairedPlannedWorkout('user-1', 'workout-1', 'planned-1')

    expect(tx.workout.updateMany).not.toHaveBeenCalled()
    expect(tx.plannedWorkout.updateMany).not.toHaveBeenCalled()
    expect(publishActivityEvent).not.toHaveBeenCalled()
  })

  it('completes a skipped plan when the athlete links the activity by hand', async () => {
    const tx = {
      $queryRaw: vi.fn(),
      planAdherence: { deleteMany: vi.fn() },
      workout: { update: vi.fn(), updateMany: vi.fn() },
      plannedWorkout: { update: vi.fn() }
    }

    await linkWorkoutToPlannedWorkout(
      tx as any,
      {
        id: 'workout-1',
        userId: 'user-1',
        duplicateOf: null,
        plannedWorkoutId: null,
        manuallyEditedFields: ['title', 'plannedWorkoutId']
      },
      'planned-1'
    )

    expect(tx.workout.update).toHaveBeenCalledWith({
      where: { id: 'workout-1' },
      data: {
        plannedWorkoutId: 'planned-1',
        autoLinkDisabledAt: null,
        manuallyEditedFields: ['title', 'plannedWorkoutId']
      }
    })
    expect(tx.plannedWorkout.update).toHaveBeenCalledWith({
      where: { id: 'planned-1' },
      data: { completed: true, completionStatus: 'COMPLETED' }
    })
  })

  it('leaves a skipped plan alone when a copy becomes visible', async () => {
    const tx = { plannedWorkout: { updateMany: vi.fn() } }

    await completeLinkedPlan(tx as any, 'planned-1')

    expect(tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: { id: 'planned-1', completionStatus: { not: 'SKIPPED' } },
      data: { completed: true, completionStatus: 'COMPLETED' }
    })
  })

  describe('a race with several recordings', () => {
    const start = Date.parse('2026-04-17T06:00:00Z')
    const leg = (id: string, type: string, startMin: number, minutes: number, extra = {}) => ({
      id,
      userId: 'user-1',
      source: 'fit_file',
      externalId: `race_session_${id}`,
      type,
      title: type,
      date: new Date(start + startMin * 60_000),
      durationSec: minutes * 60,
      plannedWorkoutId: null as string | null,
      autoLinkDisabledAt: null as Date | null,
      isDuplicate: false,
      duplicateOf: null,
      manuallyEditedFields: [],
      ...extra
    })
    const swim = () => leg('1', 'Swimming', 0, 30)
    const bike = () => leg('2', 'Cycling', 34, 90)
    const run = () => leg('3', 'Running', 127, 50)
    const race = (extra = {}) => ({
      id: 'race',
      title: 'City race',
      type: 'Triathlon',
      category: 'RACE_A',
      date: new Date('2026-04-17T00:00:00Z'),
      completed: false,
      ...extra
    })

    /** Stores the activities one by one and links each, as an import does. */
    async function importAll(plan: ReturnType<typeof race>, activities: ReturnType<typeof leg>[]) {
      const stored: typeof activities = []
      const linked = () => stored.filter(({ plannedWorkoutId }) => plannedWorkoutId === plan.id)
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
        plan.completed && where.OR ? [] : [{ ...plan, completedWorkouts: linked() }]) as any)
      vi.mocked(prisma.workout.findFirst).mockImplementation(
        (async ({ where }: any) => stored.find(({ id }) => id === where.id) ?? null) as any
      )
      vi.mocked(prisma.workout.findMany).mockImplementation((async () => [...stored]) as any)
      const tx = {
        $queryRaw: vi.fn(),
        workout: {
          findMany: vi.fn(async ({ where }: any) =>
            stored.filter((w) => where.id.in.includes(w.id) && !w.plannedWorkoutId)
          ),
          update: vi.fn(async ({ where, data }: any) =>
            Object.assign(
              stored.find(({ id }) => id === where.id)!,
              data
            )
          )
        },
        plannedWorkout: {
          updateMany: vi.fn(async ({ data }: any) => {
            Object.assign(plan, data)
            return { count: 1 }
          })
        },
        planAdherence: { deleteMany: vi.fn() }
      }
      vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(tx))
      for (const activity of activities) {
        stored.push(activity)
        await linkWorkoutToMatchingPlannedWorkout(activity as any)
      }
      return stored.filter((w) => w.plannedWorkoutId === 'race').map(({ id }) => id)
    }

    it.each([
      ['in order', () => [swim(), bike(), run()]],
      ['last session first, as FIT files are stored', () => [run(), bike(), swim()]]
    ])('completes the triathlon with all three legs (%s)', async (_, legs) => {
      const plan = race()
      expect((await importAll(plan, legs())).sort()).toEqual(['1', '2', '3'])
      expect(plan).toMatchObject({ completed: true, completionStatus: 'COMPLETED' })
    })

    it('waits for the real legs after a warm-up in all three sports', async () => {
      const plan = race({ durationSec: 3 * 3600 })
      const warmUps = [
        leg('a', 'Cycling', -100, 10),
        leg('b', 'Running', -88, 8),
        leg('c', 'Swimming', -78, 8)
      ]
      expect(await importAll(plan, warmUps)).toEqual([])
      expect(await importAll(plan, [swim(), bike(), run()])).toEqual(['1', '2', '3'])
    })

    it('uses the entered format at an event offering two races', async () => {
      const plan = race({ title: 'City Triathlon & Duathlon' })
      expect(await importAll(plan, [bike(), run()])).toEqual([])
      expect(await importAll(plan, [swim(), bike(), run()])).toEqual(['1', '2', '3'])
    })

    it('links the legs of one athlete in a relay that only the title names', async () => {
      const plan = race({ type: 'Triathlon', title: 'City Triathlon Relay' })
      expect(await importAll(plan, [bike(), run()])).toEqual(['2', '3'])
    })

    it('leaves the triathlon open without one of its sports', async () => {
      const plan = race()
      expect(await importAll(plan, [swim(), bike()])).toEqual([])
      expect(plan.completed).toBe(false)
    })

    it('leaves it open for sessions hours apart, or after an unlink of a leg', async () => {
      const lateRun = leg('3', 'Run', 300, 50)
      expect(await importAll(race(), [swim(), bike(), lateRun])).toEqual([])
      const unlinked = { ...bike(), autoLinkDisabledAt: new Date() }
      expect(await importAll(race(), [swim(), unlinked, run()])).toEqual([])
    })

    it('completes a brick session with two sports', async () => {
      const plan = race({ title: 'Brick: bike and run', type: 'Other', category: 'WORKOUT' })
      expect((await importAll(plan, [bike(), run()])).sort()).toEqual(['2', '3'])
    })

    it.each([
      ['Aquabike', [swim(), bike()]],
      ['Swimrun', [swim(), leg('3', 'Running', 31, 50)]]
    ])('completes an %s with both legs, not with one of them', async (type, legs) => {
      expect(await importAll(race({ type }), [{ ...legs[1]! }])).toEqual([])
      expect((await importAll(race({ type }), legs)).sort()).toEqual(legs.map(({ id }) => id))
    })

    it('keeps walks before and after the race separate, even when imported first', async () => {
      const walk = leg('4', 'Walking', 180, 10)
      expect((await importAll(race(), [walk, run(), bike(), swim()])).sort()).toEqual([
        '1',
        '2',
        '3'
      ])
    })

    it.each([false, true])(
      'keeps a cooldown run out of an aquabike (reverse import: %s)',
      async (reverse) => {
        const activities = [swim(), bike(), run()]
        const linked = await importAll(
          race({ type: 'Aquabike' }),
          reverse ? activities.reverse() : activities
        )
        expect(linked.sort()).toEqual(['1', '2'])
      }
    )

    it('completes an aquabike when the cooldown already belongs to a run plan', async () => {
      const cooldown = { ...run(), plannedWorkoutId: 'cooldown' }
      const plan = race({ type: 'Aquabike' })
      expect(await importAll(plan, [cooldown, bike(), swim()])).toEqual(['2', '1'])
      expect(cooldown.plannedWorkoutId).toBe('cooldown')
      expect(plan.completed).toBe(true)
    })

    it('does not complete a note about a brick with a ride and a run', async () => {
      const note = race({ title: 'Brick', type: 'Other', category: 'Note' })
      expect(await importAll(note, [bike(), run()])).toEqual([])
    })

    it('takes no strength session for a leg', async () => {
      const plan = race({ title: 'Brick', type: 'Other', category: 'WORKOUT' })
      expect(await importAll(plan, [bike(), leg('3', 'WeightTraining', 127, 30)])).toEqual([])
    })

    it('adds the last run of a duathlon that two legs completed before', async () => {
      const legs = [leg('1', 'Running', 0, 20), leg('2', 'Cycling', 22, 60)]
      const plan = race({ title: 'Duathlon', type: 'Duathlon' })
      const activities = [...legs, leg('3', 'Running', 84, 20), leg('4', 'Walking', 105, 10)]
      expect(await importAll(plan, activities)).toEqual(['1', '2', '3'])
    })

    it.each([
      ['Duathlon', 'Triathlon', false],
      ['Swimrun', 'Aquathlon', false],
      ['Aquabike', 'Duathlon', false],
      ['Swim-run', 'Swimrun', true],
      ['Triathlon', 'Multisport', true],
      ['Multi-sport', 'Aquabike', true]
    ] as const)('checks a whole %s against the planned %s', async (type, planned, matches) => {
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([race({ type: planned })] as any)
      const whole = { ...workout, type, autoLinkDisabledAt: null }
      const match = await findMatchingPlannedWorkoutForWorkout(whole)
      expect(match?.id ?? null).toBe(matches ? 'race' : null)
    })

    it.each([
      ['Brick: bike and run', 'Multisport', true],
      ['Duathlon', 'Duathlon', true],
      ['Duathlon', 'Triathlon', false],
      ['Brick: bike and run', 'Other', false],
      ['Brick: bike and run', 'Ride', false]
    ] as const)(
      'checks a plan titled %s against one %s recording',
      async (title, type, matches) => {
        const plan = race({ title, type: 'Other', category: 'WORKOUT' })
        vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([plan] as any)
        const match = await findMatchingPlannedWorkoutForWorkout({
          ...workout,
          type,
          autoLinkDisabledAt: null
        })
        expect(match?.id ?? null).toBe(matches ? 'race' : null)
      }
    )

    it('matches one recording of the whole with the triathlon', async () => {
      vi.mocked(prisma.plannedWorkout.findMany).mockResolvedValue([race()] as any)
      const whole = { ...workout, type: 'Multisport', autoLinkDisabledAt: null }
      expect(await findMatchingPlannedWorkoutForWorkout(whole)).toMatchObject({ id: 'race' })
    })
  })

  describe('a race in another time zone', () => {
    const race = {
      id: 'tokyo',
      type: 'Run',
      category: 'RACE_A',
      startTime: '08:00',
      durationSec: null,
      date: new Date('2027-01-02T00:00:00Z'),
      completed: false
    }
    const jog = { ...race, id: 'jog', category: 'WORKOUT', date: new Date('2027-01-01T00:00:00Z') }
    const recording = (rawJson: any) => ({
      ...workout,
      date: new Date('2027-01-01T23:00:00Z'),
      autoLinkDisabledAt: null,
      rawJson
    })
    const strava = { start_date_local: '2027-01-02T08:00:00Z' }

    beforeEach(() => {
      vi.mocked(prisma.user.findUnique).mockResolvedValue({
        timezone: 'America/Los_Angeles'
      } as any)
      vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where }: any) =>
        [race, jog].filter(
          (plan) =>
            plan.date.getTime() === where.date.getTime() &&
            (!where.category || where.category.in.includes(plan.category))
        )) as any)
    })

    it.each([
      ['local start', strava, 'tokyo'],
      ['Garmin offset', { startTimeOffsetInSeconds: 9 * 3600 }, 'tokyo'],
      ['no local time', {}, 'jog'],
      ['the same day', { start_date_local: '2027-01-01T15:00:00Z' }, 'jog']
    ])('uses the day at the venue (%s)', async (_, rawJson, expected) => {
      const match = await findMatchingPlannedWorkoutForWorkout(recording(rawJson))
      expect(match?.id).toBe(expected)
    })

    it('can be linked by hand, unlike a workout of another day', () => {
      const activity = recording(strava)
      const zone = 'America/Los_Angeles'
      expect(() => assertSameDayAsPlan(activity, race, zone)).not.toThrow()
      expect(() => assertSameDayAsPlan(activity, { ...race, category: 'WORKOUT' }, zone)).toThrow()
      expect(() => assertSameDayAsPlan(recording({}), race, zone)).toThrow()
    })
  })
})
