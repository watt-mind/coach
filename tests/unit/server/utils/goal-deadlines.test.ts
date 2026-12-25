import { beforeEach, describe, expect, it, vi } from 'vitest'
import { keepGoalDeadlines } from '../../../../server/utils/goal-deadlines'

const { db } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    event: { findFirst: vi.fn() },
    goal: { update: vi.fn() }
  }
}))

vi.mock('../../../../server/utils/db', () => ({ prisma: db }))

const day = (value: string) => new Date(`${value}T00:00:00.000Z`)
const race = { id: 'race', date: day('2026-10-10'), endDate: null }
const tuneUp = { id: 'tune-up', date: day('2026-09-05'), endDate: null }

async function move(
  goal: Record<string, unknown>,
  to: string,
  eventId = 'race',
  linkedAfter = [{ id: 'goal' }]
) {
  const event = eventId === 'race' ? race : tuneUp
  db.event.findFirst
    .mockResolvedValueOnce({
      id: eventId,
      goals: [{ id: 'goal', eventDate: null, events: [race, tuneUp], ...goal }]
    })
    .mockResolvedValueOnce({ ...event, date: day(to), goals: linkedAfter })
  await keepGoalDeadlines('user-1', { id: eventId }, async () => undefined)
}

describe('keepGoalDeadlines', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    db.user.findUnique.mockResolvedValue({ timezone: 'America/New_York' })
  })

  it('moves a deadline taken from the latest event, also one saved as a local end of day', async () => {
    await move({ targetDate: new Date('2026-10-11T03:59:59.000Z') }, '2026-10-24')

    expect(db.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal' },
      data: { targetDate: day('2026-10-24') }
    })
  })

  it('keeps a deadline the athlete set to another day', async () => {
    await move({ targetDate: day('2026-10-31') }, '2026-10-24')

    expect(db.goal.update).not.toHaveBeenCalled()
  })

  it('keeps the deadline of a goal that the same change unlinked', async () => {
    await move({ targetDate: day('2026-10-10') }, '2026-10-24', 'race', [])

    expect(db.goal.update).not.toHaveBeenCalled()
  })

  it('keeps the deadline when an earlier event moves', async () => {
    await move({ targetDate: day('2026-10-10') }, '2026-09-12', 'tune-up')

    expect(db.goal.update).not.toHaveBeenCalled()
  })
})
