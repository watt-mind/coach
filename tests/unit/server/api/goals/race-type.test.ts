import { beforeEach, describe, expect, it, vi } from 'vitest'

import { prisma } from '../../../../../server/utils/db'
import {
  updateEventForUser,
  updateEventInTransaction
} from '../../../../../server/utils/event-service'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('../../../../../server/utils/auth-guard', () => ({
  requireAuth: vi.fn().mockResolvedValue({ id: 'user-1' })
}))
vi.mock('../../../../../server/utils/event-service', () => ({
  updateEventForUser: vi.fn(),
  updateEventInTransaction: vi.fn(async () => async () => {})
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: vi.fn() },
    goal: { findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
    event: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn(async (run: any) => run(prisma))
  }
}))

const patch = async (body: any) =>
  (await import('../../../../../server/api/goals/[id].patch')).default({
    context: { params: { id: 'goal-1' } },
    body
  } as any)

// An update of a goal changes the event within its own transaction.
const saved = (id: string, data: object, publish = false) =>
  expect(updateEventInTransaction).toHaveBeenCalledExactlyOnceWith(
    prisma,
    'user-1',
    id,
    data,
    undefined,
    { publish }
  )
const notSaved = () => {
  expect(updateEventForUser).not.toHaveBeenCalled()
  expect(updateEventInTransaction).not.toHaveBeenCalled()
}

describe('goal race type on the linked event', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.goal.findUnique).mockResolvedValue({
      id: 'goal-1',
      userId: 'user-1',
      type: 'EVENT',
      events: [{ id: 'event-1' }]
    } as any)
    vi.mocked(prisma.goal.update).mockResolvedValue({ id: 'goal-1', type: 'EVENT' } as any)
    vi.mocked(prisma.event.findFirst).mockResolvedValue({ id: 'event-1', type: 'Ride' } as any)
  })

  it('sets the race type and its sport on the only linked event', async () => {
    await patch({ eventType: 'Half Marathon', raceTypeChosen: true })

    expect(prisma.event.findFirst).toHaveBeenCalledWith({
      where: { id: 'event-1', userId: 'user-1' }
    })
    // The event service also changes the workout of an imported race.
    saved('event-1', { type: 'Run', subType: 'Half Marathon' })
  })

  it('refuses a race type picked for a race that the goal has lost since', async () => {
    const choice = { eventType: 'Half Marathon', raceTypeChosen: true }
    await expect(patch({ ...choice, raceTypeEventId: 'old-race' })).rejects.toMatchObject({
      statusCode: 409
    })
    expect(prisma.goal.update).not.toHaveBeenCalled()
    notSaved()

    await patch({ ...choice, raceTypeEventId: 'event-1' })
    saved('event-1', { type: 'Run', subType: 'Half Marathon' })
  })

  it('refuses a race that another request detaches while the goal is edited', async () => {
    const goal = { id: 'goal-1', userId: 'user-1', type: 'EVENT' }
    vi.mocked(prisma.goal.findUnique)
      .mockResolvedValueOnce({ ...goal, events: [{ id: 'event-1' }] } as any)
      .mockResolvedValue({ ...goal, events: [{ id: 'event-2' }] } as any)

    await expect(
      patch({ eventType: 'Half Marathon', raceTypeChosen: true, raceTypeEventId: 'event-1' })
    ).rejects.toMatchObject({ statusCode: 409 })

    expect(prisma.goal.update).not.toHaveBeenCalled()
    notSaved()
  })

  it.each([
    ['sends a changed sport of an Intervals.icu race there', { priority: 'A' }, true],
    ['keeps an event without a priority from becoming a workout there', { priority: null }, false],
    ['does not send a race type that Intervals.icu does not know', { type: 'Run' }, false]
  ])('%s', async (_, fields, publish) => {
    const race = { id: 'event-1', type: 'Ride', source: 'intervals', priority: 'A', ...fields }
    vi.mocked(prisma.event.findFirst).mockResolvedValue(race as any)

    await patch({ eventType: 'Half Marathon', raceTypeChosen: true })

    saved('event-1', { type: 'Run', subType: 'Half Marathon' }, publish)
  })

  it.each([
    ['other fields are edited', { title: 'New title' }],
    ['the value is not a race type', { eventType: 'Race' }]
  ])('leaves the event alone when %s', async (_, body) => {
    await patch(body)

    notSaved()
  })

  // The mobile app sends a race type with every event goal, "Road Race" unless it knows another
  it.each([
    [{ type: 'Triathlon' }, 'Road Race', null],
    [{ type: 'Run', subType: 'Trail Run' }, 'Road Race', null],
    [{ type: null, subType: 'Duathlon' }, 'Road Race', null],
    [{ type: 'Ride' }, 'Marathon', null],
    [{ type: null }, 'Road Race', null],
    [{ type: 'Ride', subType: 'gran_fondo' }, 'Road Race', null],
    [{ type: 'Ride', subType: 'Criterium' }, 'Road Race', { type: 'Ride', subType: 'Road Race' }],
    [{ type: null }, 'Marathon', { type: 'Run', subType: 'Marathon' }],
    [{ type: 'Race' }, 'Gravel', { type: 'Ride', subType: 'Gravel' }],
    [{ type: 'TrailRun' }, 'Ultra', { type: 'TrailRun', subType: 'Ultra' }]
  ])('for the event %o, an unconfirmed %s stores %o', async (existing, eventType, data) => {
    vi.mocked(prisma.event.findFirst).mockResolvedValue({ id: 'event-1', ...existing } as any)

    await patch({ eventType })

    if (data) {
      saved('event-1', data)
    } else {
      notSaved()
    }
  })

  it('applies the type picked while creating a goal to the named event', async () => {
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      { id: 'event-1', date: new Date('2027-05-01') },
      { id: 'event-2', date: new Date('2027-06-01') }
    ] as any)
    vi.mocked(prisma.goal.create).mockResolvedValue({ id: 'goal-1' } as any)

    const create = (await import('../../../../../server/api/goals/index.post')).default
    await create({
      body: {
        type: 'EVENT',
        title: 'Races',
        eventIds: ['event-1', 'event-2'],
        eventId: 'event-2',
        eventType: 'Gravel'
      }
    } as any)

    expect(updateEventForUser).toHaveBeenCalledExactlyOnceWith(
      'user-1',
      'event-2',
      { type: 'Ride', subType: 'Gravel' },
      undefined,
      { publish: false }
    )
  })
})
