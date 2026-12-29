import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getServerSession } from '../../../../../../server/utils/session'
import { prisma } from '../../../../../../server/utils/db'
import { publishActivityEvent } from '../../../../../../server/utils/activity-realtime'
import { dispatchTask } from '../../../../../../server/utils/task-dispatcher'

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('eventHandler', (fn: any) => fn)
vi.stubGlobal('readValidatedBody', async (event: any, parse: (body: any) => any) =>
  parse(event.body)
)
vi.stubGlobal('createError', (err: any) => {
  const error = new Error(err.message || err.statusMessage)
  ;(error as any).statusCode = err.statusCode
  ;(error as any).statusMessage = err.statusMessage
  return error
})

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn()
}))

vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    plannedWorkout: {
      count: vi.fn(),
      findMany: vi.fn(),
      deleteMany: vi.fn()
    },
    event: {
      findMany: vi.fn(),
      deleteMany: vi.fn()
    },
    calendarNote: {
      findMany: vi.fn(),
      deleteMany: vi.fn()
    },
    goal: { findMany: vi.fn(async () => []), update: vi.fn() },
    trainingPlan: { findMany: vi.fn(async () => []) },
    user: { findUnique: vi.fn() },
    integration: { findFirst: vi.fn() },
    workout: { findMany: vi.fn(async () => []) },
    syncQueue: { createMany: vi.fn() },
    $queryRaw: vi.fn(),
    $transaction: vi.fn()
  }
}))

const { refreshStoredFuelingPlans } = vi.hoisted(() => ({ refreshStoredFuelingPlans: vi.fn() }))
vi.mock('../../../../../../server/utils/nutrition/refresh-stored-fueling', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  refreshStoredFuelingPlans
}))
vi.mock('../../../../../../server/utils/activity-realtime', () => ({
  publishActivityEvent: vi.fn()
}))
vi.mock('../../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

type PlannedRow = {
  id: string
  userId: string
  externalId: string
  date: Date
  title: string
  isTemplate?: boolean
  completedWorkouts?: unknown[]
}

type EventRow = {
  id: string
  userId: string
  source: string | null
  date: Date
  title: string
}

type NoteRow = {
  id: string
  userId: string
  source: string
  startDate: Date
  title: string
}

const db: { planned: PlannedRow[]; events: EventRow[]; notes: NoteRow[] } = {
  planned: [],
  events: [],
  notes: []
}

const D = (iso: string) => new Date(iso)

function seed() {
  db.planned = [
    {
      id: 'pw-num-1',
      userId: 'user-1',
      externalId: '12345',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'pw-num-2',
      userId: 'user-1',
      externalId: '67890',
      date: D('2026-06-11T12:00:00Z'),
      title: 'Rest Day'
    },
    // Locally generated workout later assigned a numeric ID by sync counts as intervals.
    {
      id: 'pw-synced',
      userId: 'user-1',
      externalId: '99999',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Synced Local'
    },
    {
      id: 'pw-ai-1',
      userId: 'user-1',
      externalId: 'ai-gen-abc123',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'pw-adhoc-1',
      userId: 'user-1',
      externalId: 'adhoc-xyz',
      date: D('2026-06-12T12:00:00Z'),
      title: 'Zwift Race'
    },
    {
      id: 'pw-uuid-1',
      userId: 'user-1',
      externalId: '550e8400-e29b-41d4-a716-446655440000',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Run'
    },
    {
      id: 'pw-out',
      userId: 'user-1',
      externalId: '11111',
      date: D('2026-07-01T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'pw-other',
      userId: 'user-2',
      externalId: '22222',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'pw-other-local',
      userId: 'user-2',
      externalId: 'ai-gen-other',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    }
  ]
  for (const row of db.planned) row.completedWorkouts = []
  db.events = [
    {
      id: 'ev-int-1',
      userId: 'user-1',
      source: 'intervals',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'ev-local-1',
      userId: 'user-1',
      source: 'manual',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'ev-local-null',
      userId: 'user-1',
      source: null,
      date: D('2026-06-10T12:00:00Z'),
      title: 'Zwift Race'
    },
    {
      id: 'ev-out',
      userId: 'user-1',
      source: 'intervals',
      date: D('2026-07-01T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'ev-other',
      userId: 'user-2',
      source: 'intervals',
      date: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    }
  ]
  db.notes = [
    {
      id: 'note-int-1',
      userId: 'user-1',
      source: 'intervals',
      startDate: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'note-local-1',
      userId: 'user-1',
      source: 'coach-wattz',
      startDate: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'note-local-2',
      userId: 'user-1',
      source: 'manual',
      startDate: D('2026-06-12T12:00:00Z'),
      title: 'Zwift Race'
    },
    {
      id: 'note-out',
      userId: 'user-1',
      source: 'intervals',
      startDate: D('2026-07-01T12:00:00Z'),
      title: 'Morning Ride'
    },
    {
      id: 'note-other',
      userId: 'user-2',
      source: 'intervals',
      startDate: D('2026-06-10T12:00:00Z'),
      title: 'Morning Ride'
    }
  ]
}

function inRange(value: Date, gte?: Date, lte?: Date) {
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime()
  if (gte && time < new Date(gte).getTime()) return false
  if (lte && time > new Date(lte).getTime()) return false
  return true
}

function matchTitle(title: string, filter: any) {
  if (filter === undefined) return true
  if (typeof filter === 'string') return title === filter
  if (filter?.contains !== undefined) {
    const haystack = filter.mode === 'insensitive' ? title.toLowerCase() : title
    const needle =
      filter.mode === 'insensitive'
        ? String(filter.contains).toLowerCase()
        : String(filter.contains)
    return haystack.includes(needle)
  }
  throw new Error(`Unsupported title filter: ${JSON.stringify(filter)}`)
}

function matchSource(source: string | null | undefined, filter: any) {
  if (filter === undefined) return true
  if (filter === null || typeof filter === 'string') return source === filter
  if (filter && typeof filter === 'object' && 'not' in filter) {
    return source != null && source !== filter.not
  }
  throw new Error(`Unsupported source filter: ${JSON.stringify(filter)}`)
}

function assertNoInvalidExternalIdFilter(where: any, model: string) {
  // PlannedWorkout.externalId is a required String: Prisma has no valid
  // nullable filter for it. Fail loudly if the handler regresses to
  // externalId: null or externalId: { not: null }.
  if (!where || typeof where !== 'object') return
  const value = (where as any).externalId
  if (value === null || value === undefined) {
    if (value === null) {
      throw new Error(
        `Invalid ${model} filter: externalId null is not valid for a required String field`
      )
    }
    return
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'not' in value &&
    (value as any).not === null
  ) {
    throw new Error(
      `Invalid ${model} filter: externalId { not: null } is not valid for a required String field`
    )
  }
}

function matchPlanned(row: PlannedRow, where: any) {
  assertNoInvalidExternalIdFilter(where, 'plannedWorkout')
  if (where.userId !== undefined && row.userId !== where.userId) return false
  if (where.id !== undefined) {
    const idFilter = where.id
    if (typeof idFilter === 'string') {
      if (row.id !== idFilter) return false
    } else if (idFilter?.in) {
      if (!idFilter.in.includes(row.id)) return false
    } else {
      throw new Error(`Unsupported id filter: ${JSON.stringify(idFilter)}`)
    }
  }
  if (where.externalId !== undefined) {
    const ext = where.externalId
    if (typeof ext === 'string') {
      if (row.externalId !== ext) return false
    } else if (ext?.in) {
      if (!ext.in.includes(row.externalId)) return false
    } else {
      throw new Error(`Unsupported externalId filter: ${JSON.stringify(ext)}`)
    }
  }
  if (where.date && !inRange(row.date, where.date.gte, where.date.lte)) return false
  if (!matchTitle(row.title, where.title)) return false
  const isTemplate = row.isTemplate ?? false
  return (where.OR ?? [{ trainingWeekId: null }]).some((option: any) =>
    option.trainingWeek ? option.trainingWeek.block.plan.isTemplate === isTemplate : !isTemplate
  )
}

function matchEvent(row: EventRow, where: any) {
  if (where.id && !where.id.in.includes(row.id)) return false
  if (where.userId !== undefined && row.userId !== where.userId) return false
  if (where.date && !inRange(row.date, where.date.gte, where.date.lte)) return false
  if (!matchTitle(row.title, where.title)) return false
  if (where.OR && !where.OR.some((option: any) => matchSource(row.source, option.source)))
    return false
  if (!matchSource(row.source, where.source)) return false
  return true
}

function matchNote(row: NoteRow, where: any) {
  if (where.id && !where.id.in.includes(row.id)) return false
  if (where.userId !== undefined && row.userId !== where.userId) return false
  if (where.startDate && !inRange(row.startDate, where.startDate.gte, where.startDate.lte))
    return false
  if (!matchTitle(row.title, where.title)) return false
  if (!matchSource(row.source, where.source)) return false
  return true
}

function project(rows: any[], select: any) {
  if (!select) return rows.map((row) => ({ ...row }))
  return rows.map((row) => {
    const out: any = {}
    for (const key of Object.keys(select)) {
      if (select[key]) out[key] = (row as any)[key]
    }
    return out
  })
}

const getHandler = async () =>
  (await import('../../../../../../server/api/workouts/planned/bulk-delete.post')).default

const rangeBody = (overrides: Record<string, any> = {}) => ({
  startDate: '2026-06-09',
  endDate: '2026-06-13',
  source: 'all',
  preview: true,
  ...overrides
})

describe('POST /api/workouts/planned/bulk-delete', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    seed()
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: 'user-1' } } as any)

    vi.mocked(prisma.plannedWorkout.findMany).mockImplementation((async ({ where, select }: any) =>
      project(
        db.planned.filter((row) => matchPlanned(row, where ?? {})),
        select
      )) as any)
    vi.mocked(prisma.plannedWorkout.count).mockImplementation(
      (async ({ where }: any) =>
        db.planned.filter((row) => matchPlanned(row, where ?? {})).length) as any
    )
    vi.mocked(prisma.plannedWorkout.deleteMany).mockImplementation((async ({ where }: any) => {
      const victims = db.planned.filter((row) => matchPlanned(row, where ?? {}))
      db.planned = db.planned.filter((row) => !victims.includes(row))
      return { count: victims.length }
    }) as any)
    vi.mocked(prisma.event.findMany).mockImplementation((async ({ where }: any) =>
      db.events.filter((row) => matchEvent(row, where ?? {}))) as any)
    vi.mocked(prisma.event.deleteMany).mockImplementation((async ({ where }: any) => {
      const victims = db.events.filter((row) => matchEvent(row, where ?? {}))
      db.events = db.events.filter((row) => !victims.includes(row))
      return { count: victims.length }
    }) as any)
    vi.mocked(prisma.calendarNote.findMany).mockImplementation((async ({ where }: any) =>
      db.notes.filter((row) => matchNote(row, where ?? {}))) as any)
    vi.mocked(prisma.calendarNote.deleteMany).mockImplementation((async ({ where }: any) => {
      const victims = db.notes.filter((row) => matchNote(row, where ?? {}))
      db.notes = db.notes.filter((row) => !victims.includes(row))
      return { count: victims.length }
    }) as any)
    vi.mocked(prisma.$transaction).mockImplementation(async (run: any) => run(prisma))
    vi.mocked(prisma.integration.findFirst).mockResolvedValue(null)
  })

  it('rejects unauthenticated callers', async () => {
    vi.mocked(getServerSession).mockResolvedValue(null as any)
    const handler = await getHandler()
    await expect(handler({ body: rangeBody() } as any)).rejects.toMatchObject({
      statusCode: 401
    })
  })

  it('tells the open calendars after the deletion only', async () => {
    const handler = await getHandler()
    await handler({ body: rangeBody() } as any)
    expect(publishActivityEvent).not.toHaveBeenCalled()

    await handler({ body: rangeBody({ preview: false }) } as any)
    expect(publishActivityEvent).toHaveBeenCalledExactlyOnceWith('user-1', {
      scope: 'calendar',
      entityType: 'bulk',
      reason: 'bulk_changed'
    })
  })

  it('previews all sources with mixed fixtures and never deletes', async () => {
    const handler = await getHandler()
    const response = await handler({ body: rangeBody() } as any)

    expect(response).toMatchObject({
      success: true,
      preview: true,
      counts: { plannedWorkouts: 6, events: 3, notes: 3, total: 12 }
    })
    expect(prisma.plannedWorkout.deleteMany).not.toHaveBeenCalled()
    expect(prisma.event.deleteMany).not.toHaveBeenCalled()
    expect(prisma.calendarNote.deleteMany).not.toHaveBeenCalled()
    expect(db.planned).toHaveLength(9)
  })

  it('previews intervals with only numeric planned IDs and intervals events/notes', async () => {
    const handler = await getHandler()
    const response = await handler({ body: rangeBody({ source: 'intervals' }) } as any)

    // Numeric: 12345, 67890, 99999 (locally generated then synced). Out-of-range
    // 11111 and other-user 22222 are excluded by date/user scoping.
    expect(response).toMatchObject({
      success: true,
      preview: true,
      counts: { plannedWorkouts: 3, events: 1, notes: 1, total: 5 }
    })
    const findWhere = vi.mocked(prisma.plannedWorkout.findMany).mock.calls[0][0]!.where
    expect(findWhere).not.toHaveProperty('externalId')
  })

  it('previews coach-wattz with only non-numeric planned IDs and non-intervals events/notes', async () => {
    const handler = await getHandler()
    const response = await handler({ body: rangeBody({ source: 'coach-wattz' }) } as any)

    expect(response).toMatchObject({
      success: true,
      preview: true,
      counts: { plannedWorkouts: 3, events: 2, notes: 2, total: 7 }
    })
    const findWhere = vi.mocked(prisma.plannedWorkout.findMany).mock.calls[0][0]!.where
    expect(findWhere).not.toHaveProperty('externalId')
  })

  it('moves a goal deadline that was taken from a deleted race', async () => {
    const goal = (days: string[]) => ({
      id: 'goal',
      targetDate: new Date('2026-07-20'),
      eventDate: null,
      events: days.map((day) => ({ id: day, date: new Date(day), endDate: null }))
    })
    vi.mocked(prisma.goal.findMany)
      .mockResolvedValueOnce([goal(['2026-06-01', '2026-07-20'])] as any)
      .mockResolvedValueOnce([goal(['2026-06-01'])] as any)
    const handler = await getHandler()

    await handler({ body: rangeBody({ preview: false }) } as any)

    expect(prisma.goal.update).toHaveBeenCalledWith({
      where: { id: 'goal' },
      data: { targetDate: new Date('2026-06-01') }
    })
  })

  it('uses equivalent selection rules for preview and deletion', async () => {
    const handler = await getHandler()
    const preview = await handler({ body: rangeBody({ source: 'coach-wattz' }) } as any)

    seed()
    const deleted = await handler({
      body: rangeBody({ source: 'coach-wattz', preview: false })
    } as any)

    expect(deleted).toMatchObject({
      success: true,
      preview: false,
      deleted: preview.counts
        ? {
            plannedWorkouts: preview.counts.plannedWorkouts,
            events: preview.counts.events,
            notes: preview.counts.notes,
            total: preview.counts.total
          }
        : {}
    })
    expect(deleted.deleted).toMatchObject({
      plannedWorkouts: 3,
      events: 2,
      notes: 2,
      total: 7
    })
    // Survivors are exactly the out-of-scope records.
    expect(db.planned.map((row) => row.id).sort()).toEqual(
      ['pw-num-1', 'pw-num-2', 'pw-synced', 'pw-out', 'pw-other', 'pw-other-local'].sort()
    )
    expect(db.events.map((row) => row.id).sort()).toEqual(['ev-int-1', 'ev-out', 'ev-other'].sort())
    expect(db.notes.map((row) => row.id).sort()).toEqual(
      ['note-int-1', 'note-out', 'note-other'].sort()
    )
  })

  it.each(['all', 'coach-wattz'])(
    'deletes only what the preview showed, not what was added since (%s)',
    async (source) => {
      const handler = await getHandler()
      const preview = await handler({ body: rangeBody({ source }) } as any)
      const date = D('2026-06-10T00:00:00Z')
      const added = { id: 'added', userId: 'user-1', title: 'New', date, source: 'manual' }
      db.planned.push({ ...added, externalId: 'adhoc-new' } as any)
      db.events.push(added as any)
      db.notes.push({ ...added, startDate: date } as any)

      const deleted = await handler({
        body: rangeBody({ source, preview: false, ids: preview.ids })
      } as any)

      expect(deleted.deleted).toEqual(preview.counts)
      for (const rows of [db.planned, db.events, db.notes]) {
        expect(rows.map((row) => row.id)).toContain('added')
      }
    }
  )

  it.each(['all', 'coach-wattz'])('keeps the workouts of saved templates (%s)', async (source) => {
    const handler = await getHandler()
    db.planned.push({
      id: 'pw-template',
      userId: 'user-1',
      externalId: 'template-1',
      date: D('2026-06-10T00:00:00Z'),
      title: 'Morning Ride',
      isTemplate: true
    })

    await handler({ body: rangeBody({ source, preview: false }) } as any)

    expect(db.planned.map((row) => row.id)).toContain('pw-template')
    const deletion = vi.mocked(prisma.plannedWorkout.deleteMany).mock.calls[0]![0]!.where!
    expect(deletion.date).toBeDefined()
  })

  it('deletes intervals selection without touching local or other-user records', async () => {
    const handler = await getHandler()
    const response = await handler({
      body: rangeBody({ source: 'intervals', preview: false })
    } as any)

    expect(response).toMatchObject({
      success: true,
      preview: false,
      deleted: { plannedWorkouts: 3, events: 1, notes: 1, total: 5 }
    })
    expect(db.planned.map((row) => row.id)).toEqual(
      expect.arrayContaining([
        'pw-ai-1',
        'pw-adhoc-1',
        'pw-uuid-1',
        'pw-out',
        'pw-other',
        'pw-other-local'
      ])
    )
    expect(db.events.map((row) => row.id)).toEqual(
      expect.arrayContaining(['ev-local-1', 'ev-local-null', 'ev-out', 'ev-other'])
    )
    expect(db.notes.map((row) => row.id)).toEqual(
      expect.arrayContaining(['note-local-1', 'note-local-2', 'note-out', 'note-other'])
    )
  })

  it('returns zero counts for an empty selection and deletes nothing', async () => {
    const handler = await getHandler()
    const preview = await handler({
      body: rangeBody({ startDate: '2025-01-01', endDate: '2025-01-02' })
    } as any)
    expect(preview).toMatchObject({
      success: true,
      preview: true,
      counts: { plannedWorkouts: 0, events: 0, notes: 0, total: 0 }
    })

    const deleted = await handler({
      body: rangeBody({ startDate: '2025-01-01', endDate: '2025-01-02', preview: false })
    } as any)
    expect(deleted).toMatchObject({
      success: true,
      preview: false,
      deleted: { plannedWorkouts: 0, events: 0, notes: 0, total: 0 }
    })
    expect(db.planned).toHaveLength(9)
    expect(db.events).toHaveLength(5)
    expect(db.notes).toHaveLength(5)
  })

  it('restricts all three models by keyword', async () => {
    const handler = await getHandler()
    const response = await handler({ body: rangeBody({ keyword: 'Zwift' }) } as any)

    expect(response).toMatchObject({
      success: true,
      preview: true,
      counts: { plannedWorkouts: 1, events: 1, notes: 1, total: 3 }
    })
  })

  it('restricts all three models by date range', async () => {
    const handler = await getHandler()
    const response = await handler({
      body: rangeBody({ startDate: '2026-06-12', endDate: '2026-06-12' })
    } as any)

    expect(response).toMatchObject({
      success: true,
      preview: true,
      counts: { plannedWorkouts: 1, events: 0, notes: 1, total: 2 }
    })
  })

  it('never counts or deletes another user\u2019s records', async () => {
    const handler = await getHandler()
    const preview = await handler({ body: rangeBody() } as any)
    expect(preview.counts!.total).toBe(12)

    const deleted = await handler({ body: rangeBody({ preview: false }) } as any)
    expect(deleted.deleted!.total).toBe(12)
    // pw-out is outside the requested date range, so it survives alongside user-2 records.
    expect(db.planned.map((row) => row.id).sort()).toEqual(
      ['pw-out', 'pw-other', 'pw-other-local'].sort()
    )
    expect(db.events.map((row) => row.id).sort()).toEqual(['ev-out', 'ev-other'].sort())
    expect(db.notes.map((row) => row.id).sort()).toEqual(['note-out', 'note-other'].sort())
  })

  it.each([
    { completed: true },
    { completionStatus: 'COMPLETED' },
    { completedWorkouts: [{ id: 'ride-1' }] }
  ])('keeps the published event of a completed workout: %o', async (completion) => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'int-1' } as any)
    for (const row of db.planned) Object.assign(row, { completedWorkouts: [] })
    Object.assign(db.planned[2]!, { managedBy: 'COACH_WATTS', ...completion })

    const handler = await getHandler()
    const result = await handler({ body: rangeBody({ preview: false }) } as any)

    expect(result.deleted!.total).toBe(12)
    const queued = vi.mocked(prisma.syncQueue.createMany).mock.calls.flatMap(([args]) => args!.data)
    expect(queued).not.toContainEqual(
      expect.objectContaining({ entityType: 'planned_workout', operation: 'DELETE' })
    )
  })

  it('queues the removal of published events and leaves imported ones', async () => {
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'int-1' } as any)
    for (const row of db.planned) Object.assign(row, { completedWorkouts: [] })
    Object.assign(db.planned[0]!, { managedBy: 'USER' })
    Object.assign(db.planned[2]!, { managedBy: 'COACH_WATTS' })

    const handler = await getHandler()
    await handler({ body: rangeBody({ preview: false }) } as any)

    expect(vi.mocked(prisma.syncQueue.createMany).mock.calls[0]![0]!.data).toEqual([
      expect.objectContaining({ entityId: 'pw-synced', payload: { externalId: '99999' } })
    ])
  })

  it('leaves past imported races on Intervals.icu and only remembers them', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: D('2026-06-20T08:00:00Z') })
    Object.assign(db.events[0]!, { externalId: '55' })
    const handler = await getHandler()
    await handler({ body: rangeBody({ preview: false }) } as any).finally(() => vi.useRealTimers())

    const rows = vi.mocked(prisma.syncQueue.createMany).mock.calls.flatMap(([args]) => args!.data)
    expect(rows.filter(({ entityType }: any) => entityType === 'racing_event')).toEqual([
      expect.objectContaining({
        operation: 'HIDE',
        status: 'COMPLETED',
        payload: { id: 'ev-int-1', externalId: '55' }
      })
    ])
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('leaves a past race on Intervals.icu also when its workout was published (CW-1462)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: D('2026-06-20T08:00:00Z') })
    vi.mocked(prisma.integration.findFirst).mockResolvedValue({ id: 'int-1' } as any)
    for (const row of db.planned) Object.assign(row, { completedWorkouts: [] })
    const publishTargets = [{ externalId: '55', createdByCoachWatts: true }]
    Object.assign(db.planned[0]!, { externalId: '55', managedBy: 'USER', publishTargets })
    Object.assign(db.events[0]!, { externalId: '55' })
    const handler = await getHandler()
    await handler({ body: rangeBody({ preview: false }) } as any).finally(() => vi.useRealTimers())

    const rows = vi.mocked(prisma.syncQueue.createMany).mock.calls.flatMap(([args]) => args!.data)
    expect(rows.filter(({ payload }: any) => payload.externalId === '55')).toEqual([
      expect.objectContaining({ operation: 'HIDE' })
    ])
  })

  it('refreshes the fueling of the days that lose a race', async () => {
    db.planned = []
    const handler = await getHandler()
    const dates = db.events.filter((row) => matchEvent(row, { id: { in: ['ev-int-1'] } }))
    await handler({
      body: rangeBody({
        preview: false,
        ids: { plannedWorkouts: [], events: ['ev-int-1'], notes: [] }
      })
    } as any)

    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
      'user-1',
      dates.map(({ date }) => date),
      'PlannedBulkDelete',
      { includePast: true }
    )
  })

  it('queues the removal of imported races, so that the next import leaves them out', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: D('2026-06-01T08:00:00Z') })
    Object.assign(db.events[0]!, { externalId: '55' })
    const handler = await getHandler()
    await handler({ body: rangeBody({ preview: false }) } as any).finally(() => vi.useRealTimers())

    const queued = vi.mocked(prisma.syncQueue.createMany).mock.calls.flatMap(([args]) => args!.data)
    expect(queued.filter(({ operation }: any) => operation === 'DELETE')).toEqual([
      expect.objectContaining({
        entityType: 'racing_event',
        entityId: 'ev-int-1',
        operation: 'DELETE',
        payload: { id: 'ev-int-1', externalId: '55' },
        status: 'PENDING'
      })
    ])
    expect(dispatchTask).toHaveBeenCalledWith('process-sync-queue', {})
  })

  it('says how many imported workouts stay in Intervals.icu', async () => {
    db.events = []
    const handler = await getHandler()
    const result: any = await handler({ body: rangeBody({ preview: false }) } as any)

    const queued = vi.mocked(prisma.syncQueue.createMany).mock.calls.flatMap(([args]) => args!.data)
    const hidden = queued.filter(
      (row: any) => row.operation === 'HIDE' && row.entityType === 'planned_workout'
    )
    expect(hidden.length).toBeGreaterThan(0)
    expect(result.stayInIntervals).toBe(hidden.length)
  })

  it('refreshes the fueling of a day that only loses its race', async () => {
    db.planned = []
    const date = D('2026-06-12T00:00:00Z')
    db.events = [{ id: 'race', userId: 'user-1', source: null, title: 'Marathon', date }]
    const handler = await getHandler()
    await handler({ body: rangeBody({ preview: false }) } as any)

    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith('user-1', [date], 'PlannedBulkDelete', {
      includePast: true
    })
  })

  it('remembers imported notes, so that the next import leaves them out', async () => {
    Object.assign(db.notes[0]!, { externalId: '77' })
    const handler = await getHandler()
    await handler({ body: rangeBody({ preview: false }) } as any)

    expect(vi.mocked(prisma.syncQueue.createMany).mock.calls.at(-1)![0]!.data).toEqual([
      expect.objectContaining({
        entityType: 'calendar_note',
        entityId: 'note-int-1',
        payload: { externalId: '77' },
        status: 'COMPLETED'
      })
    ])
  })

  it('keeps the event/note source behavior for local selections', async () => {
    const handler = await getHandler()
    await handler({ body: rangeBody({ source: 'coach-wattz', preview: false }) } as any)

    const eventWheres = vi.mocked(prisma.event.deleteMany).mock.calls.map((call) => call[0]!.where)
    const noteWheres = vi
      .mocked(prisma.calendarNote.deleteMany)
      .mock.calls.map((call) => call[0]!.where)
    expect(eventWheres).toEqual([
      expect.objectContaining({
        OR: [{ source: null }, { source: { not: 'intervals' } }],
        userId: 'user-1'
      })
    ])
    expect(noteWheres[0]).toMatchObject({ source: { not: 'intervals' }, userId: 'user-1' })
  })

  it('classifies planned external IDs by the numeric convention', async () => {
    const mod = await import('../../../../../../server/api/workouts/planned/bulk-delete.post')
    expect(mod.isIntervalsPlannedExternalId('12345')).toBe(true)
    expect(mod.isIntervalsPlannedExternalId('99999')).toBe(true)
    expect(mod.isIntervalsPlannedExternalId('ai-gen-abc123')).toBe(false)
    expect(mod.isIntervalsPlannedExternalId('ai_gen_abc')).toBe(false)
    expect(mod.isIntervalsPlannedExternalId('adhoc-xyz')).toBe(false)
    expect(mod.isIntervalsPlannedExternalId('550e8400-e29b-41d4-a716-446655440000')).toBe(false)
    expect(
      mod.selectPlannedWorkoutIdsForSource(
        [
          { id: 'a', externalId: '123' },
          { id: 'b', externalId: 'ai-gen-x' }
        ],
        'all'
      )
    ).toEqual(['a', 'b'])
  })
})
