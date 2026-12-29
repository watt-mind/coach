import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keepGoalDeadlines } from '../../../../server/utils/goal-deadlines'

const { db } = vi.hoisted(() => ({
  db: {
    $queryRaw: vi.fn(),
    user: { findUnique: vi.fn() },
    goal: { findMany: vi.fn(), update: vi.fn() },
    trainingPlan: { findMany: vi.fn(), update: vi.fn() }
  }
}))

vi.mock('../../../../server/utils/db', () => ({ prisma: db }))

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const race = { id: 'race', date: day('2026-10-10'), endDate: null }
const tuneUp = { id: 'tune-up', date: day('2026-09-05'), endDate: null }
type Events = (typeof race)[]

async function change(
  goal: Record<string, unknown>,
  before: Events,
  after: Events,
  linkedGoalIds?: string[]
) {
  const stored = { id: 'goal', eventDate: null, ...goal }
  db.goal.findMany
    .mockResolvedValueOnce([{ ...stored, events: before }])
    .mockResolvedValueOnce([{ ...stored, events: after }])
  await keepGoalDeadlines('user-1', { id: 'race' }, async () => undefined, db as any, linkedGoalIds)
}

const movedTo = (value: string) => ({ ...race, date: day(value) })

describe('keepGoalDeadlines', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.user.findUnique.mockResolvedValue({ timezone: 'America/New_York' })
    db.trainingPlan.findMany.mockResolvedValue([])
  })

  const updated = (value: string) =>
    expect(db.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal' },
      data: { targetDate: day(value) }
    })

  it('moves a deadline taken from the latest event, also one saved as a local end of day', async () => {
    await change(
      { targetDate: new Date('2026-10-11T03:59:59.000Z') },
      [race, tuneUp],
      [movedTo('2026-10-24'), tuneUp]
    )

    updated('2026-10-24')
  })

  it('moves an active plan that ends on the old deadline, and keeps one with its own end', async () => {
    db.trainingPlan.findMany.mockResolvedValue([
      { id: 'follows', targetDate: day('2026-10-10') },
      { id: 'own', targetDate: day('2026-10-31') }
    ])

    await change({ targetDate: day('2026-10-10') }, [race], [movedTo('2026-10-24')])

    expect(db.trainingPlan.findMany.mock.calls[0]![0].where).toEqual({
      userId: 'user-1',
      goalId: 'goal',
      status: { in: ['ACTIVE', 'DRAFT'] },
      isTemplate: false
    })
    expect(db.trainingPlan.update.mock.calls).toEqual([
      [{ where: { id: 'follows' }, data: { targetDate: day('2026-10-24') } }]
    ])
  })

  it('moves a plan that ends on an earlier race of the goal, unless a race is left on that day', async () => {
    const plan = { id: 'plan', targetDate: day('2026-09-05') }
    const later = { ...tuneUp, date: day('2026-09-12') }
    db.trainingPlan.findMany.mockResolvedValue([plan])

    await change({ targetDate: day('2026-10-10') }, [race, tuneUp], [race, later])
    expect(db.trainingPlan.update.mock.calls).toEqual([
      [{ where: { id: 'plan' }, data: { targetDate: day('2026-09-12') } }]
    ])
    expect(db.goal.update).not.toHaveBeenCalled()

    db.trainingPlan.update.mockClear()
    const sameDay = { ...tuneUp, id: 'same-day' }
    await change({ targetDate: day('2026-10-10') }, [race, tuneUp, sameDay], [race, later, sameDay])
    expect(db.trainingPlan.update).not.toHaveBeenCalled()
  })

  describe('a race over several days', () => {
    const weekend = (first: string, last: string) => ({
      ...race,
      date: day(first),
      endDate: day(last) as any
    })
    const before = weekend('2026-10-09', '2026-10-11')

    it('takes dates on its first day along, and a plan that ends there (CW-1562)', async () => {
      db.trainingPlan.findMany.mockResolvedValue([{ id: 'plan', targetDate: day('2026-10-09') }])
      const dates = { eventDate: day('2026-10-09'), targetDate: day('2026-10-09') }
      await change({ type: 'EVENT', ...dates }, [before], [weekend('2026-10-23', '2026-10-25')])

      const moved = day('2026-10-23')
      expect(db.goal.update.mock.calls).toEqual([
        [{ where: { id: 'goal' }, data: { eventDate: moved, targetDate: moved } }]
      ])
      expect(db.trainingPlan.update.mock.calls).toEqual([
        [{ where: { id: 'plan' }, data: { targetDate: moved } }]
      ])
    })

    it('gives up its first day when it is removed, unless another race is on that day', async () => {
      const dates = { eventDate: day('2026-10-09'), targetDate: day('2026-10-09') }
      const plan = { id: 'plan', targetDate: day('2026-10-09') }
      db.trainingPlan.findMany.mockResolvedValue([plan])
      await change({ type: 'EVENT', ...dates }, [before, tuneUp], [tuneUp])

      const left = day('2026-09-05')
      expect(db.goal.update.mock.calls).toEqual([
        [{ where: { id: 'goal' }, data: { eventDate: left, targetDate: left } }]
      ])
      expect(db.trainingPlan.update.mock.calls).toEqual([
        [{ where: { id: 'plan' }, data: { targetDate: left } }]
      ])

      db.goal.update.mockClear()
      const sameDay = { ...tuneUp, id: 'same-day', date: day('2026-10-09') }
      await change({ type: 'EVENT', ...dates }, [before, sameDay], [sameDay])
      expect(db.goal.update).not.toHaveBeenCalled()
    })

    it('takes the first day along when the race moves by its own length', async () => {
      const dates = { targetDate: day('2026-10-09') }
      await change({ type: 'EVENT', ...dates }, [before], [weekend('2026-10-07', '2026-10-09')])
      updated('2026-10-07')
    })

    it('moves a plan that ends on an earlier race which now takes several days', async () => {
      const plan = { id: 'plan', targetDate: day('2026-09-05') }
      const longer = { ...tuneUp, endDate: day('2026-09-06') as any }
      db.trainingPlan.findMany.mockResolvedValue([plan])
      await change({ targetDate: day('2026-10-10') }, [race, tuneUp], [race, longer])
      expect(db.trainingPlan.update.mock.calls).toEqual([
        [{ where: { id: 'plan' }, data: { targetDate: day('2026-09-06') } }]
      ])
    })

    it('keeps its first day when only the last one changes, and a date of its own', async () => {
      const dates = { eventDate: day('2026-10-09'), targetDate: day('2026-11-30') }
      await change({ type: 'EVENT', ...dates }, [before], [weekend('2026-10-09', '2026-10-12')])
      expect(db.goal.update).not.toHaveBeenCalled()
    })
  })

  it('lets changes of the same athlete take turns before it reads the goals', async () => {
    await change({ targetDate: day('2026-10-10') }, [race], [movedTo('2026-10-24')])

    expect(db.$queryRaw.mock.calls[0]![0].join('')).toContain('FROM "User"')
    expect(db.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      db.goal.findMany.mock.invocationCallOrder[0]!
    )
  })

  it('keeps a deadline the athlete set to another day', async () => {
    await change({ targetDate: day('2026-10-31') }, [race, tuneUp], [movedTo('2026-10-24'), tuneUp])

    expect(db.goal.update).not.toHaveBeenCalled()
  })

  it('keeps the deadline when an earlier event moves', async () => {
    await change(
      { targetDate: day('2026-10-10') },
      [race, tuneUp],
      [race, { ...tuneUp, date: day('2026-09-12') }]
    )

    expect(db.goal.update).not.toHaveBeenCalled()
  })

  it('follows a later race that is linked to the goal', async () => {
    await change({ targetDate: day('2026-09-05') }, [tuneUp], [tuneUp, race], ['goal'])

    updated('2026-10-10')
    expect(db.goal.findMany.mock.calls[0]![0].where).toEqual({
      userId: 'user-1',
      OR: [{ events: { some: { id: 'race', userId: 'user-1' } } }, { id: { in: ['goal'] } }]
    })
  })

  it('falls back to the last remaining race when the latest is unlinked or deleted', async () => {
    await change({ targetDate: day('2026-10-10') }, [race, tuneUp], [tuneUp])

    updated('2026-09-05')
  })

  it('keeps the deadline of a goal left without events', async () => {
    await change({ targetDate: day('2026-10-10') }, [race], [])

    expect(db.goal.update).not.toHaveBeenCalled()
  })

  describe('when a goal without events gets a race', () => {
    it('keeps a deadline that the athlete can have entered, and its plan (CW-1462)', async () => {
      const targetDate = day('2026-09-05')
      db.trainingPlan.findMany.mockResolvedValue([{ id: 'plan', targetDate }])

      await change({ type: 'EVENT', targetDate }, [], [race], ['goal'])

      expect(db.goal.update).not.toHaveBeenCalled()
      expect(db.trainingPlan.update).not.toHaveBeenCalled()
    })

    it('moves the deadline and plan on the stored day of a deleted race', async () => {
      const targetDate = day('2026-09-05')
      db.trainingPlan.findMany.mockResolvedValue([{ id: 'plan', targetDate }])

      await change({ type: 'EVENT', targetDate, eventDate: targetDate }, [], [race], ['goal'])

      expect(db.goal.update).toHaveBeenCalledWith({
        where: { id: 'goal' },
        data: { targetDate: day('2026-10-10'), eventDate: day('2026-10-10') }
      })
      expect(db.trainingPlan.update.mock.calls).toEqual([
        [{ where: { id: 'plan' }, data: { targetDate: day('2026-10-10') } }]
      ])
    })

    it('keeps a deadline next to the day of the old race, and moves that day', async () => {
      const dates = { eventDate: day('2026-09-05'), targetDate: day('2026-12-31') }
      await change({ type: 'EVENT', ...dates }, [], [race], ['goal'])

      expect(db.goal.update).toHaveBeenCalledExactlyOnceWith({
        where: { id: 'goal' },
        data: { eventDate: day('2026-10-10') }
      })
    })

    it('keeps the deadline of another goal', async () => {
      await change({ type: 'PERFORMANCE', targetDate: day('2026-09-05') }, [], [race], ['goal'])

      expect(db.goal.update).not.toHaveBeenCalled()
    })
  })
})

describe('a goal that loses its last race (CW-1516)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.user.findUnique.mockResolvedValue({ timezone: 'America/New_York' })
    db.trainingPlan.findMany.mockResolvedValue([])
  })

  it.each([
    ['its own deadline', { targetDate: day('2026-11-01') }, null],
    ['no copy of the day', { targetDate: day('2026-10-10') }, { targetDate: null }],
    ['no first day', { targetDate: day('2026-10-09') }, { targetDate: null }],
    [
      'no event date',
      { targetDate: day('2026-11-01'), eventDate: day('2026-10-10') },
      { eventDate: null }
    ]
  ])('keeps %s', async (_name, dates, data) => {
    const twoDays = { ...race, date: day('2026-10-09'), endDate: day('2026-10-10') as any }
    await change({ type: 'EVENT', ...dates }, [twoDays], [])
    expect(db.goal.update.mock.calls).toEqual(data ? [[{ where: { id: 'goal' }, data }]] : [])
  })

  it('no longer lets a plan end on the day of the race', async () => {
    const plan = {
      startDate: day('2026-08-03'),
      blocks: [{ durationWeeks: 8 }, { durationWeeks: 2 }]
    }
    db.trainingPlan.findMany.mockResolvedValue([
      { ...plan, id: 'follows', targetDate: day('2026-10-10') },
      { ...plan, id: 'own', targetDate: day('2026-10-31') }
    ])
    await change({ type: 'EVENT', targetDate: day('2026-10-10') }, [race], [])
    expect(db.trainingPlan.update.mock.calls).toEqual([
      [{ where: { id: 'follows' }, data: { targetDate: day('2026-10-12') } }]
    ])
  })

  it('gets the day of its next race', async () => {
    await change({ type: 'EVENT', targetDate: null }, [], [race], ['goal'])
    expect(db.goal.update.mock.calls).toEqual([
      [{ where: { id: 'goal' }, data: { targetDate: day('2026-10-10') } }]
    ])
  })

  it('keeps dates that had no race', async () => {
    const typed = day('2026-10-10')
    await change({ type: 'EVENT', eventDate: typed, targetDate: typed }, [], [])
    expect(db.goal.update).not.toHaveBeenCalled()
  })
})
