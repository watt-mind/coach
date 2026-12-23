import { beforeEach, describe, expect, it, vi } from 'vitest'
import { eventRepository } from '../../../../../server/utils/repositories/eventRepository'
import { prisma } from '../../../../../server/utils/db'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    event: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    goal: { findMany: vi.fn() }
  }
}))

const GOAL_OWNERS: Record<string, string> = {
  'own-1': 'user-1',
  'own-2': 'user-1',
  foreign: 'user-2'
}

describe('eventRepository goal ownership', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(prisma.goal.findMany).mockImplementation((async ({ where }: any) =>
      where.id.in
        .filter((id: string) => GOAL_OWNERS[id] === where.userId)
        .map((id: string) => ({ id }))) as any)
    vi.mocked(prisma.event.findUnique).mockResolvedValue({ userId: 'user-1' } as any)
  })

  const linkError = { statusCode: 403, message: 'Not authorized to link one or more goals' }

  it.each([
    ['foreign', ['foreign']],
    ['nonexistent', ['missing']],
    ['mixed', ['own-1', 'foreign']]
  ])('rejects %s goal ids with the same 403 and writes nothing', async (_name, goalIds) => {
    await expect(eventRepository.create('user-1', { goalIds })).rejects.toMatchObject(linkError)
    await expect(eventRepository.update('ev-1', 'user-1', { goalIds })).rejects.toMatchObject(
      linkError
    )
    expect(prisma.event.create).not.toHaveBeenCalled()
    expect(prisma.event.update).not.toHaveBeenCalled()
  })

  it('links and replaces own goals, tolerating duplicates', async () => {
    const goalIds = ['own-1', 'own-2', 'own-1']
    const links = [{ id: 'own-1' }, { id: 'own-2' }]

    await eventRepository.create('user-1', { title: 'Race', goalIds })
    await eventRepository.update('ev-1', 'user-1', { title: 'Race', goalIds })

    expect(prisma.event.create).toHaveBeenCalledWith({
      data: { title: 'Race', userId: 'user-1', goals: { connect: links } }
    })
    expect(prisma.event.update).toHaveBeenCalledWith({
      where: { id: 'ev-1' },
      data: { title: 'Race', goals: { set: links } }
    })
  })

  it('clears links with an empty array and leaves them alone when omitted', async () => {
    await eventRepository.update('ev-1', 'user-1', { goalIds: [] })
    await eventRepository.update('ev-1', 'user-1', { title: 'Race' })

    const [cleared, omitted] = vi.mocked(prisma.event.update).mock.calls
    expect(cleared![0].data.goals).toEqual({ set: [] })
    expect(omitted![0].data.goals).toBeUndefined()
    expect(prisma.goal.findMany).not.toHaveBeenCalled()
  })

  it('getById returns only goals of the event owner, also for a public event', async () => {
    vi.mocked(prisma.event.findUnique).mockResolvedValue({
      id: 'ev-1',
      userId: 'user-1',
      isPublic: true,
      goals: [
        { id: 'own-1', userId: 'user-1' },
        { id: 'foreign', userId: 'user-2' }
      ]
    } as any)

    for (const viewer of ['user-1', 'user-2']) {
      const event = await eventRepository.getById('ev-1', viewer)
      expect(event!.goals.map((goal) => goal.id)).toEqual(['own-1'])
    }
  })

  it('getForUser matches goals to the owner of each event', async () => {
    const goals = [
      { id: 'own-1', userId: 'user-1', title: 'Mine', status: 'ACTIVE' },
      { id: 'foreign', userId: 'user-2', title: 'Theirs', status: 'ACTIVE' }
    ]
    vi.mocked(prisma.event.findMany).mockResolvedValue([
      { id: 'ev-1', userId: 'user-1', goals },
      { id: 'ev-2', userId: 'user-2', goals }
    ] as any)

    const events = await eventRepository.getForUser('user-1', { includePublic: true })

    expect(events.map((event) => event.goals)).toEqual([
      [{ id: 'own-1', title: 'Mine', status: 'ACTIVE' }],
      [{ id: 'foreign', title: 'Theirs', status: 'ACTIVE' }]
    ])
  })
})
