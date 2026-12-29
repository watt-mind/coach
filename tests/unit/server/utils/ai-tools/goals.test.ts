import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ goals: [] as any[], events: [] as any[] }))
const h = vi.hoisted(() => ({
  createGoal: vi.fn(async (_userId: string, data: any) => ({
    success: true,
    goal: { id: data.id ?? 'goal-new', title: data.title }
  })),
  updateGoal: vi.fn(),
  createEvent: vi.fn(async (_userId: string, input: any, id?: string, check?: any) => {
    await check?.((await import('../../../../../server/utils/db')).prisma)
    return { ...input, id: id ?? 'event-new', syncStatus: 'PENDING' }
  }),
  updateEvent: vi.fn()
}))

vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    goal: {
      findFirst: async ({ where }: any) => db.goals.find(({ id }) => id === where.id) ?? null,
      findMany: async () => db.goals
    },
    event: {
      findFirst: async ({ where }: any) => db.events.find(({ id }) => id === where.id) ?? null,
      findMany: async ({ where }: any) =>
        db.events.filter(
          (event) =>
            !where.date ||
            (event.id !== where.id?.not &&
              event.date < where.date.lt &&
              (event.endDate ?? event.date) >= where.OR[0].date.gte)
        )
    }
  }
}))
vi.mock('../../../../../server/utils/goal-service', () => ({
  createGoalForUser: h.createGoal,
  updateGoalForUser: h.updateGoal
}))
vi.mock('../../../../../server/utils/event-service', () => ({
  createEventForUser: h.createEvent,
  updateEventForUser: h.updateEvent
}))
vi.mock('../../../../../server/utils/goal-live-values', () => ({
  loadGoalProfile: async () => ({ weight: 72, ftp: 250 }),
  loadGoalWeek: async () => undefined
}))

const { goalTools } = await import('../../../../../server/utils/ai-tools/goals')
const { isWriteRefusal } = await import('../../../../../server/utils/ai-tools/write-refusal')
const { pinApprovalTargets, refuseChangedRecord, refuseChangedTarget } =
  await import('../../../../../server/utils/chat/approval-pins')

const tools: Record<string, any> = goalTools('user-1', 'Europe/Berlin')
const run = (toolName: string, args: any, context: object = {}) => {
  expect(tools[toolName].inputSchema.safeParse(args)).toMatchObject({ success: true })
  return tools[toolName].execute(args, { toolCallId: 'c', messages: [], context })
}
const updatedAt = new Date('2026-05-01T10:00:00Z')

beforeEach(() => {
  vi.clearAllMocks()
  db.events = [
    {
      id: 'event-1',
      title: 'Berlin Marathon',
      date: new Date('2026-09-27'),
      endDate: null,
      type: 'Run',
      subType: 'Marathon',
      syncStatus: 'SYNCED',
      updatedAt
    }
  ]
  db.goals = [
    {
      id: 'goal-1',
      title: 'Stronger',
      type: 'PERFORMANCE',
      status: 'ACTIVE',
      metric: 'FTP (Watts)',
      targetValue: 280,
      targetDate: new Date('2026-10-01'),
      aiContext: 'Type: PERFORMANCE. Goal: Stronger.',
      events: [],
      updatedAt
    }
  ]
  h.updateGoal.mockImplementation(async (_userId, id, change) => ({
    goal: { ...db.goals[0], id, ...change, targetDate: null }
  }))
  h.updateEvent.mockImplementation(async (_userId, _id, change) => ({ ...db.events[0], ...change }))
})

it('lists goals with their live value, and events', async () => {
  await expect(run('get_goals_and_events', {})).resolves.toMatchObject({
    goals: [{ goal_id: 'goal-1', current_value: 250, target_date: '2026-10-01' }],
    events: [{ event_id: 'event-1', date: '2026-09-27', race_type: 'Marathon' }]
  })
})

it('asks the athlete before every change', async () => {
  for (const name of ['create_goal', 'update_goal', 'create_event', 'update_event']) {
    await expect(tools[name].needsApproval()).resolves.toBe(true)
  }
})

describe('moving a race', () => {
  const move = { event_id: 'event-1', event_title: 'Berlin Marathon', date: '2026-10-04' }

  it('changes only what was named, from the version that was read', async () => {
    await expect(run('update_event', move)).resolves.toMatchObject({
      success: true,
      event: { date: '2026-10-04' }
    })
    expect(h.updateEvent).toHaveBeenCalledWith(
      'user-1',
      'event-1',
      { date: new Date('2026-10-04') },
      updatedAt,
      { check: expect.any(Function) }
    )
  })

  it('clears nothing for the empty texts of a model', async () => {
    const blank = { start_time: '', end_date: '', location: '', description: ' ', terrain: '' }
    await run('update_event', { ...move, ...blank })
    expect(h.updateEvent.mock.lastCall![2]).toEqual({ date: new Date('2026-10-04') })
  })

  it.each([
    ['moved', { date: new Date('2026-09-28') }],
    ['renamed', { title: 'Marathon Berlin 2026' }]
  ])('is refused when the race was %s since', async (_name, change) => {
    const approval = { toolCallId: 'c', toolName: 'update_event', args: move }
    const [pinned] = await pinApprovalTargets('user-1', [approval])
    await expect(refuseChangedTarget('user-1', pinned!)).resolves.toBeNull()
    Object.assign(db.events[0], change)
    await expect(refuseChangedTarget('user-1', pinned!)).resolves.toMatchObject({ success: false })
    await expect(
      run('update_event', move, {
        refuseIfChanged: (record: unknown) => refuseChangedRecord(pinned!, record)
      })
    ).resolves.toMatchObject({ success: false })
    expect(h.updateEvent).not.toHaveBeenCalled()
  })

  it.each([
    [{ ...move, event_title: 'Vienna Half' }],
    [{ ...move, event_title: 'Marathon' }],
    [{ ...move, date: '2026-02-30' }],
    [{ ...move, end_date: '2026-10-01' }],
    [{ ...move, start_time: 'noon' }],
    [{ ...move, event_id: 'event-other' }],
    [{ event_id: 'event-1', event_title: 'Berlin Marathon' }]
  ])('refuses %j', async (args) => {
    const result = await run('update_event', args)
    expect(isWriteRefusal(result)).toBe(true)
    expect(h.updateEvent).not.toHaveBeenCalled()
  })
})

describe('a new race', () => {
  const race = {
    title: 'City 10k',
    date: '2026-06-14',
    race_type: 'Running (10k)',
    distance_km: 10
  }

  it('is saved like the form does it, once for a repeated turn', async () => {
    const context = { lineageId: 'turn-1' }
    const result = await run('create_event', race, context)
    await run('create_event', race, context)
    const [[, input, id], [, , secondId]] = h.createEvent.mock.calls as any
    expect(input).toMatchObject({
      date: new Date('2026-06-14'),
      type: 'Run',
      subType: 'Running (10k)',
      distance: 10,
      priority: 'B'
    })
    expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-8[\da-f]{3}-[\da-f]{12}$/)
    expect(secondId).toBe(id)
    expect(result).toHaveProperty('sync_note')
  })

  it('is refused on the day of another event, until the athlete confirms', async () => {
    const sameDay = { ...race, date: '2026-09-27' }
    await expect(run('create_event', sameDay)).resolves.toMatchObject({
      success: false,
      existing_events: [{ event_id: 'event-1' }]
    })
    await expect(run('create_event', { ...sameDay, allow_same_day: true })).resolves.toMatchObject({
      success: true
    })
  })

  it('is refused on a later day of an event over several days', async () => {
    db.events[0].endDate = new Date('2026-09-29')
    const result = await run('create_event', { ...race, date: '2026-09-28' })
    expect(isWriteRefusal(result)).toBe(true)
    expect(result).toMatchObject({ existing_events: [{ title: 'Berlin Marathon' }] })
  })

  it('is no race for a camp, so that its days keep their training', async () => {
    const camp = { title: 'Mallorca', date: '2026-03-02', end_date: '2026-03-06' }
    const other = { type: 'Other', subType: 'Other', priority: null }
    for (const args of [camp, { ...camp, race_type: 'Other' }]) {
      await expect(run('create_event', args)).resolves.toMatchObject({ event: { is_race: false } })
      expect(h.createEvent.mock.lastCall![1]).toMatchObject(other)
    }
    await expect(run('create_event', { ...camp, race_type: 'Road Race' })).resolves.toMatchObject({
      event: { is_race: true, priority: 'B' }
    })
    await expect(run('create_event', { ...camp, priority: 'C' })).resolves.toMatchObject({
      event: { is_race: true, priority: 'C' }
    })
  })
})

describe('moving an event onto another one', () => {
  const move = { event_id: 'event-2', event_title: 'Tour' }
  beforeEach(() => {
    db.events.push({
      ...db.events[0],
      id: 'event-2',
      title: 'Tour',
      date: new Date('2026-09-20'),
      endDate: new Date('2026-09-22')
    })
  })

  it.each([{ date: '2026-09-25' }, { end_date: '2026-09-27' }])(
    'needs a confirmation for %j',
    async (change) => {
      await expect(run('update_event', { ...move, ...change })).resolves.toMatchObject({
        success: false,
        existing_events: [{ event_id: 'event-1' }]
      })
      await expect(
        run('update_event', { ...move, ...change, allow_same_day: true })
      ).resolves.toMatchObject({ success: true })
    }
  )

  it('does not ask again about an event that it already shares days with', async () => {
    db.events[1].endDate = new Date('2026-09-28')
    await expect(run('update_event', { ...move, end_date: '2026-09-29' })).resolves.toMatchObject({
      success: true
    })
  })
})

describe('goals', () => {
  it('starts a weight goal in kg from the current weight', async () => {
    await run('create_goal', { title: 'Lose weight', type: 'BODY_COMPOSITION', target_value: 68 })
    expect(h.createGoal).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ metric: 'weight_kg', targetValue: 68, startValue: 72 })
    )
  })

  it.each([
    { title: 'Race well', type: 'EVENT' },
    { title: 'Race', type: 'EVENT', event_ids: ['event-1'], target_date: '2026-09-01' },
    { title: 'Faster', type: 'PERFORMANCE' },
    { title: 'Train more', type: 'CONSISTENCY', metric: 'FTP (Watts)' }
  ])('refuses %j', async (args) => {
    expect(isWriteRefusal(await run('create_goal', args))).toBe(true)
    expect(h.createGoal).not.toHaveBeenCalled()
  })

  it('changes name and target of a goal', async () => {
    await run('update_goal', {
      goal_id: 'goal-1',
      goal_title: 'Stronger',
      title: 'FTP 300',
      target_value: 300
    })
    const [, , change, seenAt] = h.updateGoal.mock.lastCall as any
    expect(change).toMatchObject({
      title: 'FTP 300',
      targetValue: 300,
      aiContext: 'Type: PERFORMANCE. Goal: FTP 300.'
    })
    expect(change.targetDate).toBeUndefined()
    expect(seenAt).toBe(updatedAt)
  })

  it('keeps deadline and description for the empty texts of a model', async () => {
    const goal = { goal_id: 'goal-1', goal_title: 'Stronger' }
    await run('update_goal', { ...goal, target_value: 300, target_date: '', description: '' })
    const change = h.updateGoal.mock.lastCall![2]
    expect(change).toMatchObject({ targetValue: 300 })
    expect(change.targetDate).toBeUndefined()
    expect(change.description).toBeUndefined()
  })

  it('leaves the deadline of a race goal to its race', async () => {
    db.goals[0].events = [{ date: new Date('2026-10-01'), endDate: null }]
    const result = await run('update_goal', {
      goal_id: 'goal-1',
      goal_title: 'Stronger',
      target_date: '2026-11-01'
    })
    expect(result).toMatchObject({ error: expect.stringContaining('update_event') })
    expect(h.updateGoal).not.toHaveBeenCalled()
  })

  it('moves a deadline that is on no day of the linked race, but not that of a race goal', async () => {
    db.goals[0].events = [{ date: new Date('2026-09-27'), endDate: null }]
    const change = { goal_id: 'goal-1', goal_title: 'Stronger', target_date: '2026-11-01' }
    await expect(run('update_goal', change)).resolves.toMatchObject({ success: true })
    db.goals[0].type = 'EVENT'
    await expect(run('update_goal', change)).resolves.toMatchObject({ success: false })
  })

  it('passes on why the service refused, and hides no failure as a refusal', async () => {
    const change = { goal_id: 'goal-1', goal_title: 'Stronger', target_value: 300 }
    h.updateGoal.mockRejectedValueOnce(Object.assign(new Error('Changed'), { statusCode: 409 }))
    const refused = await run('update_goal', change)
    expect(refused).toEqual({ success: false, error: 'Changed' })
    expect(isWriteRefusal(refused)).toBe(true)
    h.updateGoal.mockRejectedValueOnce(Object.assign(new Error('Failed'), { statusCode: 500 }))
    expect(isWriteRefusal(await run('update_goal', change))).toBe(false)
  })
})
