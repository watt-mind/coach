import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requireAuth } from '../../../../../server/utils/auth-guard'
import { prisma } from '../../../../../server/utils/db'
import { createEventForUser, updateEventForUser } from '../../../../../server/utils/event-service'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).statusMessage = err.statusMessage || err.message
  return error
})

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    goal: {
      create: vi.fn(),
      findUnique: vi.fn(),
      update: vi.fn()
    },
    user: {
      findUnique: vi.fn().mockResolvedValue({ timezone: 'America/New_York' })
    },
    event: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn()
    },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma))
  }
}))

vi.mock('../../../../../server/utils/event-service', () => ({
  createEventForUser: vi.fn(),
  updateEventForUser: vi.fn()
}))

const getHandler = async () => (await import('../../../../../server/api/goals/index.post')).default

describe('POST /api/goals event IDOR', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: new Date('2026-08-20T12:00:00Z'), toFake: ['Date'] })
    vi.mocked(requireAuth).mockResolvedValue({ id: 'attacker-1' } as any)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['a blank title', { title: '  ' }, 'title'],
    ['a deadline in the past', { targetDate: '2019-05-01' }, 'deadline'],
    ['an impossible weight', { targetValue: -5 }, 'Weight'],
    ['a negative commitment', { type: 'CONSISTENCY', metric: 'Hours', targetValue: -3 }, 'zero']
  ])('refuses %s', async (_name, fields, message) => {
    const handler = await getHandler()
    await expect(
      handler({ body: { type: 'BODY_COMPOSITION', title: 'Race weight', ...fields } } as any)
    ).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining(message) })
    expect(prisma.goal.create).not.toHaveBeenCalled()
  })

  it('rejects foreign eventIds and never creates the goal', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    await expect(
      handler({
        body: {
          type: 'EVENT',
          title: 'Stolen race',
          eventIds: ['victim-event-1']
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 403,
      statusMessage: 'Not authorized to link one or more events'
    })

    expect(prisma.event.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['victim-event-1'] },
        userId: 'attacker-1'
      },
      select: { id: true }
    })
    expect(prisma.goal.create).not.toHaveBeenCalled()
  })

  it('rejects when eventIds mixes owned and foreign ids', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([{ id: 'owned-event-1' }] as any)

    await expect(
      handler({
        body: {
          type: 'EVENT',
          title: 'Mixed events',
          eventIds: ['owned-event-1', 'victim-event-1']
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 403,
      statusMessage: 'Not authorized to link one or more events'
    })

    expect(prisma.goal.create).not.toHaveBeenCalled()
  })

  it('rejects a foreign eventId and never creates the goal', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([])

    await expect(
      handler({
        body: {
          type: 'EVENT',
          title: 'Stolen race',
          eventId: 'victim-event-1'
        }
      } as any)
    ).rejects.toMatchObject({
      statusCode: 403,
      statusMessage: 'Not authorized to link one or more events'
    })

    expect(prisma.event.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['victim-event-1'] },
        userId: 'attacker-1'
      },
      select: { id: true }
    })
    expect(prisma.goal.create).not.toHaveBeenCalled()
  })

  it('links owned eventIds after ownership verification', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      { id: 'owned-event-1' },
      { id: 'owned-event-2' }
    ] as any)
    vi.mocked(prisma.goal.create).mockResolvedValue({
      id: 'goal-1',
      title: 'My race'
    } as any)

    await expect(
      handler({
        body: {
          type: 'EVENT',
          title: 'My race',
          targetDate: '2026-09-01T00:00:00.000Z',
          eventIds: ['owned-event-1', 'owned-event-2']
        }
      } as any)
    ).resolves.toMatchObject({
      success: true,
      goal: { id: 'goal-1', title: 'My race' }
    })

    expect(prisma.event.findMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['owned-event-1', 'owned-event-2'] },
        userId: 'attacker-1'
      },
      select: { id: true }
    })
    expect(prisma.goal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'attacker-1',
        title: 'My race',
        events: {
          connect: [{ id: 'owned-event-1' }, { id: 'owned-event-2' }]
        }
      })
    })
  })

  it('takes the deadline from the race days under the lock that moving a race takes', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.event.findMany)
      .mockResolvedValueOnce([{ id: 'race' }] as any)
      .mockResolvedValueOnce([{ date: new Date('2026-09-08T00:00:00Z'), endDate: null }] as any)
    vi.mocked(prisma.goal.create).mockResolvedValue({ id: 'goal-1' } as any)

    await handler({ body: { type: 'EVENT', title: 'My race', eventIds: ['race'] } } as any)

    const [locked] = vi.mocked(prisma.$queryRaw).mock.invocationCallOrder
    expect(locked).toBeLessThan(vi.mocked(prisma.event.findMany).mock.invocationCallOrder[1]!)
    expect(vi.mocked(prisma.goal.create).mock.calls[0]![0].data).toMatchObject({
      targetDate: new Date('2026-09-08T00:00:00Z')
    })
  })

  it('stores a chosen day as UTC midnight, whichever form the client sends', async () => {
    const handler = await getHandler()
    vi.mocked(prisma.goal.create).mockResolvedValue({ id: 'goal-1' } as any)

    await handler({
      body: {
        type: 'BODY_COMPOSITION',
        title: 'Race weight',
        targetDate: '2026-09-02T03:59:59.000Z',
        eventDate: '2026-09-01T04:00:00.000Z'
      }
    } as any)

    expect(prisma.goal.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        targetDate: new Date('2026-09-01T00:00:00.000Z'),
        eventDate: new Date('2026-09-01T00:00:00.000Z')
      })
    })
  })
})

describe('POST /api/goals with an id chosen by the client (CW-1428)', () => {
  const id = '3f1c7f0e-6a63-4b0e-9d0c-2f8a5b1f7c11'
  const body = { id, type: 'CONSISTENCY', title: 'Routine', metric: 'Workouts', targetValue: 3 }
  const post = async () => (await getHandler())({ body } as any)

  afterEach(() => {
    vi.useRealTimers()
  })

  beforeEach(() => {
    // Before the day of the race that the goals here are for
    vi.useFakeTimers({ now: new Date('2026-08-20T12:00:00Z'), toFake: ['Date'] })
    vi.resetAllMocks()
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.goal.create).mockResolvedValue({ id, title: 'Routine' } as any)
    vi.mocked(prisma.goal.update).mockResolvedValue({ id, title: 'Routine' } as any)
  })

  it('creates the goal under that id', async () => {
    await expect(post()).resolves.toMatchObject({ goal: { id } })
    expect(vi.mocked(prisma.goal.create).mock.calls[0]![0].data).toMatchObject({ id })
  })

  it('finds the goal again when the request is repeated', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({ userId: 'user-1', events: [] } as any)
    await expect(post()).resolves.toMatchObject({ goal: { id } })
    expect(prisma.goal.create).not.toHaveBeenCalled()
    expect(prisma.goal.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id, userId: 'user-1' } })
    )
  })

  it('creates one goal when the request arrives twice at once', async () => {
    vi.mocked(prisma.goal.findUnique)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ userId: 'user-1', events: [] } as any)
    vi.mocked(prisma.goal.create).mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
    )
    await expect(post()).resolves.toMatchObject({ goal: { id } })
  })

  describe('with a new race', () => {
    const race = {
      id,
      type: 'EVENT',
      title: 'New race',
      eventData: { title: 'New race', date: '2026-09-01T00:00:00.000Z' }
    }
    const postRace = async () => (await getHandler())({ body: race } as any)

    beforeEach(() => {
      vi.mocked(prisma.event.findMany).mockResolvedValue([
        { date: new Date('2026-09-01T00:00:00.000Z'), endDate: null }
      ] as any)
      vi.mocked(createEventForUser).mockResolvedValue({ id } as any)
    })

    it('leaves a race alone that an earlier try had linked', async () => {
      // The first request, with a chosen race, was saved. Then a new race was typed in instead.
      vi.mocked(prisma.goal.findUnique).mockResolvedValue({
        userId: 'user-1',
        events: [{ id: 'chosen-race' }]
      } as any)
      await postRace()
      expect(updateEventForUser).not.toHaveBeenCalled()
      // This one also publishes the race.
      expect(createEventForUser).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ title: 'New race', date: new Date('2026-09-01T00:00:00.000Z') }),
        id
      )
      expect(vi.mocked(prisma.goal.update).mock.calls[0]![0].data).toMatchObject({
        events: { set: [{ id }] }
      })
    })

    it('finds the race again, also when the goal was not saved', async () => {
      const createdAt = new Date('2026-08-01T10:00:00Z')
      vi.mocked(prisma.event.findFirst).mockResolvedValue({ id, createdAt } as any)
      vi.mocked(updateEventForUser).mockResolvedValue({} as any)
      await postRace()
      expect(createEventForUser).not.toHaveBeenCalled()
      expect(updateEventForUser).toHaveBeenCalledWith(
        'user-1',
        id,
        expect.objectContaining({ title: 'New race', updatedAt: createdAt }),
        // An edit since then has another version, and is kept
        createdAt
      )
      expect(vi.mocked(prisma.goal.create).mock.calls[0]![0].data).toMatchObject({
        events: { connect: [{ id }] }
      })
    })

    it('keeps a race that was edited while the same request arrived twice', async () => {
      vi.mocked(prisma.event.findFirst)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id } as any)
      vi.mocked(createEventForUser).mockRejectedValue(
        Object.assign(new Error('The event was changed'), { statusCode: 409 })
      )
      await expect(postRace()).resolves.toMatchObject({ goal: { id } })
    })
  })

  describe('while the goal is edited (CW-1460)', () => {
    const at = new Date('2026-08-01T10:00:00Z')
    const created = { id, userId: 'user-1', title: 'Routine', createdAt: at, updatedAt: at }
    const edited = { ...created, title: 'Edited', updatedAt: new Date('2026-08-01T10:05:00Z') }
    const missing = Object.assign(new Error('Record not found'), { code: 'P2025' })

    it('answers with the edited goal when the edit comes first', async () => {
      vi.mocked(prisma.goal.findUnique)
        .mockResolvedValueOnce(created as any)
        .mockResolvedValueOnce(edited as any)
      vi.mocked(prisma.goal.update).mockRejectedValueOnce(missing)

      await expect(post()).resolves.toMatchObject({ goal: { title: 'Edited' } })
      expect(vi.mocked(prisma.goal.update).mock.calls[0]![0].where).toMatchObject({ updatedAt: at })
    })

    it('does so too when the request arrived twice at once', async () => {
      vi.mocked(prisma.goal.findUnique)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(edited as any)
      vi.mocked(prisma.goal.create).mockRejectedValue(
        Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
      )

      await expect(post()).resolves.toMatchObject({ goal: { title: 'Edited' } })
      expect(prisma.goal.update).not.toHaveBeenCalled()
    })

    it.each([
      ['applies the form after its race moved the deadline', created.title, 1],
      ['leaves a goal alone that was edited while its race was saved', 'Edited', 0]
    ])('%s', async (_name, title, updates) => {
      vi.mocked(prisma.event.findFirst).mockResolvedValue({ id, createdAt: at } as any)
      vi.mocked(prisma.event.findMany).mockResolvedValue([{ date: at, endDate: null }] as any)
      vi.mocked(updateEventForUser).mockResolvedValue({} as any)
      vi.mocked(prisma.goal.findUnique)
        .mockResolvedValueOnce(created as any)
        .mockResolvedValueOnce({ ...edited, title } as any)
      const eventData = { title: 'Race', date: '2026-09-02T00:00:00.000Z' }

      await (
        await getHandler()
      )({ body: { id, type: 'EVENT', title: 'Race', eventData } } as any)

      expect(prisma.goal.update).toHaveBeenCalledTimes(updates)
    })
  })

  it('clears what was taken out before the request was repeated', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({ userId: 'user-1' } as any)
    await (
      await getHandler()
    )({ body: { id, type: 'PERFORMANCE', title: 'Climb' } } as any)
    expect(vi.mocked(prisma.goal.update).mock.calls[0]![0].data).toMatchObject({
      metric: null,
      targetValue: null
    })
  })

  it('refuses the id of a goal of another athlete', async () => {
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({ userId: 'user-2', events: [] } as any)
    await expect(post()).rejects.toMatchObject({ statusCode: 403 })
    expect(prisma.goal.create).not.toHaveBeenCalled()
    expect(prisma.goal.update).not.toHaveBeenCalled()
  })
})

describe('POST /api/goals deadline taken from a linked race', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.useFakeTimers({ now: new Date('2026-08-20T12:00:00Z'), toFake: ['Date'] })
    vi.mocked(requireAuth).mockResolvedValue({ id: 'user-1' } as any)
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      { id: 'race', date: new Date('2026-08-19T00:00:00Z'), endDate: null }
    ] as any)
    vi.mocked(prisma.goal.create).mockResolvedValue({ id: 'goal-1', title: 'Race' } as any)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it.each([
    ['a chosen race', { eventIds: ['race'] }],
    ['a new race', { eventData: { title: 'Race', date: '2026-08-19T09:00:00.000Z' } }]
  ])('refuses %s that is over, as an entered date would be', async (_name, events) => {
    const post = (await getHandler())({
      body: { type: 'EVENT', title: 'Race', ...events }
    } as any)

    await expect(post).rejects.toMatchObject({ statusCode: 400 })
    expect(prisma.goal.create).not.toHaveBeenCalled()
    expect(prisma.event.create).not.toHaveBeenCalled()
  })
})
