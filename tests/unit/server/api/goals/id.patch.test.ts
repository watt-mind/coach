import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message)
  ;(error as any).statusCode = err.statusCode
  return error
})

vi.mock('../../../../../server/utils/race-day-sessions', () => ({
  clearNewRaceDays: vi.fn(async () => ({ dates: [], queuedRemovals: 0 }))
}))
vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: vi.fn().mockResolvedValue({ timezone: 'America/New_York' })
    },
    goal: {
      findUnique: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn()
    },
    event: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      upsert: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn()
    },
    integration: { findFirst: vi.fn() },
    trainingPlan: { findMany: vi.fn().mockResolvedValue([]), update: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma))
  }
}))

vi.mock('../../../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

vi.mock('../../../../../server/utils/goal-live-values', () => ({
  loadGoalProfile: async () => ({ ftp: 210, weight: 70 }),
  loadGoalWeek: async () => ({ hours: 5.5, workouts: 4, tss: 320 })
}))

const getHandler = async () => (await import('../../../../../server/api/goals/[id].patch')).default

const ownedGoal = {
  id: 'goal-1',
  userId: 'attacker-1',
  title: 'Race weight',
  events: []
}

describe('PATCH /api/goals/:id event IDOR', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'attacker-1' } as any)
    vi.mocked(prisma.goal.findUnique).mockResolvedValue(ownedGoal as any)
  })

  it('allows editing a goal whose event was already deleted', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({ ...ownedGoal, type: 'EVENT' } as any)
    await expect(
      (await getHandler())({
        context: { params: { id: 'goal-1' } },
        body: { title: 'Edited', eventIds: [] }
      } as any)
    ).resolves.toMatchObject({ success: true })
    expect(prisma.goal.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ title: 'Edited' }) })
    )
  })
  it('rejects an empty title', async () => {
    await expect(
      (await getHandler())({ context: { params: { id: 'goal-1' } }, body: { title: ' ' } } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
  })
  it('rejects turning a goal into an event goal without an event', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      type: 'PERFORMANCE',
      events: []
    } as any)
    await expect(
      (await getHandler())({
        context: { params: { id: 'goal-1' } },
        body: { type: 'EVENT', eventIds: [] }
      } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
  })
  it('also when the request leaves the events out, but not when it brings one', async () => {
    const goal = { ...ownedGoal, type: 'PERFORMANCE' }
    vi.mocked(prisma.goal.findUnique).mockResolvedValue(goal as any)
    vi.mocked(prisma.event.create).mockResolvedValue({ id: 'new', date: new Date() } as any)
    const patch = async (body: any) =>
      (await getHandler())({ context: { params: { id: 'goal-1' } }, body } as any)

    await expect(patch({ type: 'EVENT' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(patch({ type: 'EVENT', eventData: { title: 'Race' } })).rejects.toMatchObject({
      statusCode: 400
    })
    expect(prisma.goal.update).not.toHaveBeenCalled()
    await expect(
      patch({ type: 'EVENT', eventData: { title: 'Race', date: '2027-05-01' } })
    ).resolves.toMatchObject({ success: true })

    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...goal,
      events: [{ id: 'race' }]
    } as any)
    await expect(patch({ type: 'EVENT' })).resolves.toMatchObject({ success: true })
  })
  it('rejects removing the last event from an event goal', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      type: 'EVENT',
      events: [{ id: 'race' }]
    } as any)
    await expect(
      (await getHandler())({ context: { params: { id: 'goal-1' } }, body: { eventIds: [] } } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.goal.update).not.toHaveBeenCalled()
  })

  it('rejects foreign eventIds and never updates the goal', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    await expect(
      handler({
        context: { params: { id: 'goal-1' } },
        body: { eventIds: ['victim-event-1'] }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Not authorized to link one or more events'
    })

    expect(prisma.event.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['victim-event-1'] },
        userId: 'attacker-1'
      },
      select: { id: true }
    })
    expect(prisma.goal.update).not.toHaveBeenCalled()
  })

  it('rejects when eventIds mixes owned and foreign ids', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ id: 'owned-event-1' }] as any)

    await expect(
      handler({
        context: { params: { id: 'goal-1' } },
        body: { eventIds: ['owned-event-1', 'victim-event-1'] }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Not authorized to link one or more events'
    })

    expect(prisma.goal.update).not.toHaveBeenCalled()
  })

  it('rejects a foreign eventId and never updates the goal', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    await expect(
      handler({
        context: { params: { id: 'goal-1' } },
        body: { eventId: 'victim-event-1' }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 403,
      message: 'Not authorized to link one or more events'
    })

    expect(prisma.event.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['victim-event-1'] },
        userId: 'attacker-1'
      },
      select: { id: true }
    })
    expect(prisma.goal.update).not.toHaveBeenCalled()
  })

  it('gives only the events a new version whose link changes', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      events: [{ id: 'kept' }, { id: 'removed' }]
    } as any)
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ id: 'kept' }, { id: 'added' }] as any)
    await (
      await getHandler()
    )({ context: { params: { id: 'goal-1' } }, body: { eventIds: ['kept', 'added'] } } as any)
    expect(prisma.event.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ['removed', 'added'] }, userId: 'attacker-1' },
      data: { updatedAt: expect.any(Date) }
    })
  })

  it('links owned eventIds after ownership verification', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      { id: 'owned-event-1' },
      { id: 'owned-event-2' }
    ] as any)
    vi.mocked(prisma.goal.update).mockResolvedValue({
      id: 'goal-1',
      userId: 'attacker-1'
    } as any)

    await expect(
      handler({
        context: { params: { id: 'goal-1' } },
        body: { eventIds: ['owned-event-1', 'owned-event-2'] }
      } as any)
    ).resolves.toMatchObject({
      success: true,
      goal: { id: 'goal-1' }
    })

    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: expect.objectContaining({
        events: {
          set: [{ id: 'owned-event-1' }, { id: 'owned-event-2' }]
        }
      })
    })
  })
})

describe('PATCH /api/goals/:id editable fields', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'attacker-1' } as any)
    vi.mocked(prisma.goal.findUnique).mockResolvedValue(ownedGoal as any)
    vi.mocked(prisma.goal.update).mockResolvedValue(ownedGoal as any)
  })

  it('ignores protected scalars, raw relations, and unknown fields', async () => {
    const handler = await getHandler()
    await handler({
      context: { params: { id: 'goal-1' } },
      body: {
        title: 'Updated goal',
        id: 'replacement-id',
        userId: 'victim-1',
        createdAt: '2000-01-01',
        updatedAt: '2000-01-01',
        user: { connect: { id: 'victim-1' } },
        events: { connect: [{ id: 'victim-event-1' }] },
        trainingPlans: { create: { userId: 'victim-1' } },
        unknownField: true
      }
    } as any)

    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: { title: 'Updated goal', updatedAt: expect.any(Date) }
    })
    expect(prisma.event.findMany).not.toHaveBeenCalled()
    expect(prisma.event.create).not.toHaveBeenCalled()
    expect(prisma.event.update).not.toHaveBeenCalled()
    expect(prisma.event.upsert).not.toHaveBeenCalled()
  })

  it('preserves every editable field and converts both dates', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      events: [{ id: 'race' }]
    } as any)
    const handler = await getHandler()
    const edits = {
      type: 'EVENT',
      title: 'Race goal',
      description: '',
      metric: 'distance',
      currentValue: 0,
      targetValue: 0,
      startValue: 0,
      targetDate: '2099-01-01T00:00:00.000Z',
      eventDate: '2099-01-02T00:00:00.000Z',
      eventType: 'RACE',
      status: 'ACTIVE',
      priority: 'HIGH',
      aiContext: null,
      distance: 0,
      duration: 0,
      elevation: 0,
      phase: '',
      terrain: ''
    }
    await handler({ context: { params: { id: 'goal-1' } }, body: edits } as any)

    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: {
        ...edits,
        targetDate: new Date(edits.targetDate),
        eventDate: new Date(edits.eventDate),
        updatedAt: expect.any(Date)
      }
    })
  })

  it('starts a goal with another metric anew, and lets a goal that ends keep its value', async () => {
    const stored = {
      ...ownedGoal,
      type: 'PERFORMANCE',
      status: 'ACTIVE',
      metric: 'VO2 Max',
      startValue: 50,
      currentValue: 52
    }
    vi.mocked(prisma.goal.findUnique).mockResolvedValue(stored as any)
    const saved = async (body: any) => {
      vi.mocked(prisma.goal.update).mockClear()
      await (
        await getHandler()
      )({ context: { params: { id: 'goal-1' } }, body } as any)
      return vi.mocked(prisma.goal.update).mock.calls[0]![0].data
    }

    expect(await saved({ metric: 'FTP (Watts)', targetValue: 250 })).toMatchObject({
      startValue: 210,
      currentValue: 210
    })
    expect(await saved({ metric: 'Max Heart Rate' })).toMatchObject({
      startValue: null,
      currentValue: null
    })
    expect(await saved({ metric: 'VO2 Max', targetValue: 60 })).not.toHaveProperty('startValue')

    vi.mocked(prisma.goal.findUnique).mockResolvedValue({ ...stored, metric: 'FTP' } as any)
    expect(await saved({ status: 'COMPLETED' })).toMatchObject({ currentValue: 210 })
    expect(await saved({ title: 'Other' })).not.toHaveProperty('currentValue')
  })

  it('refuses a blank title and a changed deadline in the past, not old values', async () => {
    const handler = await getHandler()
    const old = {
      id: 'goal-1',
      userId: 'attacker-1',
      type: 'BODY_COMPOSITION',
      title: 'Lose weight',
      metric: 'weight_kg',
      targetDate: new Date('2019-05-01T00:00:00Z'),
      targetValue: -5,
      events: []
    }
    vi.mocked(prisma.goal.findUnique).mockResolvedValue(old as any)
    const patch = (body: any) => handler({ context: { params: { id: 'goal-1' } }, body } as any)

    await expect(patch({ title: ' ' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(patch({ targetDate: '2019-05-02' })).rejects.toMatchObject({ statusCode: 400 })
    await expect(patch({ targetValue: -6 })).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.goal.update).not.toHaveBeenCalled()

    await patch({ title: ' Race weight ', targetDate: '2019-05-02T03:59:59Z', targetValue: -5 })
    expect(vi.mocked(prisma.goal.update).mock.calls[0]![0].data).toMatchObject({
      title: 'Race weight'
    })
  })

  it('preserves explicit null dates without adding omitted fields', async () => {
    const handler = await getHandler()
    await handler({
      context: { params: { id: 'goal-1' } },
      body: { targetDate: null, eventDate: null, description: null }
    } as any)
    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: { targetDate: null, eventDate: null, description: null, updatedAt: expect.any(Date) }
    })
  })

  it('links a validated owned eventId despite a raw relation payload', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ id: 'owned-event-1' }] as any)
    await handler({
      context: { params: { id: 'goal-1' } },
      body: {
        eventId: 'owned-event-1',
        events: { connect: { id: 'victim-event-1' } }
      }
    } as any)
    expect(prisma.event.findMany).toHaveBeenCalledWith({
      where: { id: { in: ['owned-event-1'] }, userId: 'attacker-1' },
      select: { id: true }
    })
    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: { events: { set: [{ id: 'owned-event-1' }] }, updatedAt: expect.any(Date) }
    })
  })

  it('allows clearing event links through eventIds', async () => {
    const handler = await getHandler()
    await handler({
      context: { params: { id: 'goal-1' } },
      body: { eventIds: [] }
    } as any)
    expect(prisma.event.findMany).not.toHaveBeenCalled()
    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: { events: { set: [] }, updatedAt: expect.any(Date) }
    })
  })

  it('retains eventData upserts scoped to the authenticated user', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.upsert).mockResolvedValue({ id: 'owned-event-1' } as any)
    await handler({
      context: { params: { id: 'goal-1' } },
      body: {
        eventData: {
          externalId: 'race-1',
          source: 'MANUAL',
          title: 'Race',
          date: '2027-01-01T00:00:00.000Z',
          userId: 'victim-1'
        },
        events: { connect: { id: 'victim-event-1' } }
      }
    } as any)
    expect(prisma.event.upsert).toHaveBeenCalledWith({
      where: {
        userId_source_externalId: {
          userId: 'attacker-1',
          source: 'MANUAL',
          externalId: 'race-1'
        }
      },
      update: expect.objectContaining({ title: 'Race', date: new Date('2027-01-01') }),
      create: expect.objectContaining({ userId: 'attacker-1', title: 'Race' })
    })
    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal-1' },
      data: { events: { connect: { id: 'owned-event-1' } }, updatedAt: expect.any(Date) }
    })
  })

  it('returns 400 when numeric or date fields have invalid types', async () => {
    const handler = await getHandler()
    await expect(
      handler({
        context: { params: { id: 'goal-1' } },
        body: { targetValue: 'not-a-number' }
      } as any)
    ).rejects.toMatchObject({ statusCode: 400 })

    await expect(
      handler({
        context: { params: { id: 'goal-1' } },
        body: { targetDate: 'not-a-date' }
      } as any)
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.goal.update).not.toHaveBeenCalled()
  })

  it.each([
    [404, null],
    [403, { ...ownedGoal, userId: 'someone-else' }]
  ])('answers %i before it checks the payload', async (statusCode, goal) => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue(goal as any)
    const event = { context: { params: { id: 'goal-1' } }, body: { targetValue: 'x' } }
    await expect((await getHandler())(event as any)).rejects.toMatchObject({ statusCode })
  })
})

describe('PATCH /api/goals/:id with other races', () => {
  const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
  const race = { id: 'race', date: day('2026-10-10'), endDate: null }
  const later = { id: 'later', date: day('2026-11-07'), endDate: null }
  const stored = { id: 'goal-1', targetDate: day('2026-10-10'), eventDate: null }

  beforeEach(() => {
    vi.useFakeTimers({ now: day('2026-09-01'), toFake: ['Date'] })
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'attacker-1' } as any)
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({ ...ownedGoal, events: [race] } as any)
    vi.mocked(prisma.event.findMany).mockResolvedValue([race, later] as any)
    vi.mocked(prisma.goal.findMany)
      .mockResolvedValueOnce([{ ...stored, events: [race] }] as any)
      .mockResolvedValueOnce([{ ...stored, events: [race, later] }] as any)
    vi.mocked(prisma.trainingPlan.findMany).mockResolvedValueOnce([
      { id: 'plan', targetDate: day('2026-10-10') }
    ] as any)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const patch = async (body: any) =>
    (await getHandler())({
      context: { params: { id: 'goal-1' } },
      body: { eventIds: ['race', 'later'], ...body }
    } as any)
  const savedDeadline = () =>
    vi
      .mocked(prisma.goal.update)
      .mock.calls.flatMap(([{ data }]) => (data.targetDate ? [data.targetDate] : []))
      .at(-1)

  it('moves the deadline and the plan to the new last race', async () => {
    await patch({})

    expect(savedDeadline()).toEqual(day('2026-11-07'))
    expect(prisma.trainingPlan.update).toHaveBeenCalledWith({
      where: { id: 'plan' },
      data: { targetDate: day('2026-11-07') }
    })
  })

  it('keeps the deadline that the athlete sends along', async () => {
    await patch({ targetDate: '2026-10-10T00:00:00.000Z' })

    expect(savedDeadline()).toEqual(day('2026-10-10'))
    expect(prisma.trainingPlan.update).toHaveBeenCalled()
  })
})

describe('PATCH /api/goals/:id of a weekly commitment', () => {
  it.each([
    ['workouts_per_week', 4],
    ['weekly_hours', 5.5],
    ['weekly_tss', 320]
  ])('keeps what was reached when a %s goal ends', async (metric, reached) => {
    vi.clearAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'attacker-1' } as any)
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      ...ownedGoal,
      type: 'CONSISTENCY',
      title: 'Every week',
      metric,
      startValue: 0,
      currentValue: 0
    } as any)

    await (
      await getHandler()
    )({ context: { params: { id: 'goal-1' } }, body: { status: 'COMPLETED' } } as any)

    expect(vi.mocked(prisma.goal.update).mock.calls[0]![0].data).toMatchObject({
      currentValue: reached
    })
  })
})
