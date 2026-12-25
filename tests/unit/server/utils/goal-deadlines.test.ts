import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keepGoalDeadlines } from '../../../../server/utils/goal-deadlines'

const { db } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    goal: { findMany: vi.fn(), update: vi.fn() }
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
  await keepGoalDeadlines('user-1', { id: 'race' }, async () => undefined, undefined, linkedGoalIds)
}

const movedTo = (value: string) => ({ ...race, date: day(value) })

describe('keepGoalDeadlines', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.user.findUnique.mockResolvedValue({ timezone: 'America/New_York' })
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
})
