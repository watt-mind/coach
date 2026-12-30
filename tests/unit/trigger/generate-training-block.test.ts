import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { refreshStoredFuelingPlans } from '../../../server/utils/nutrition/refresh-stored-fueling'
import { logger } from '@trigger.dev/sdk/v3'
import { getCurrentFitnessSummary } from '../../../server/utils/training-stress'
import { getUserAiSettings } from '../../../server/utils/ai-user-settings'
import { runGenerateTrainingBlock } from '../../../trigger/generate-training-block'

import { loadRecoveryState } from '../../../server/utils/plans/recovery-need'

const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  upload: vi.fn(),
  processDelete: vi.fn(),
  structure: vi.fn(),
  dispatchSaved: vi.fn(),
  clearEndedPlans: vi.fn(async () => ({ dates: [] as Date[], queuedRemovals: 0 })),
  endGeneratedWeeks: vi.fn(),
  processQueuedRemovals: vi.fn(),
  prisma: {
    bodyMeasurementEntry: { findFirst: vi.fn() },
    calendarNote: { findMany: vi.fn(async () => []) },
    trainingBlock: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
    report: { findFirst: vi.fn() },
    workoutStructureGenerationRun: { findMany: vi.fn(async (): Promise<any[]> => []) },
    plannedWorkout: { findMany: vi.fn() },
    syncQueue: { updateMany: vi.fn() },
    llmUsage: { findFirst: vi.fn() },
    event: { findMany: vi.fn() },
    workout: {
      findMany: vi.fn(async (): Promise<any[]> => []),
      findFirst: vi.fn(async (): Promise<any> => null)
    },
    $transaction: vi.fn()
  },
  tx: {
    $queryRaw: vi.fn(),
    calendarNote: { findMany: vi.fn(async () => []) },
    trainingBlock: { findUnique: vi.fn() },
    event: { findMany: vi.fn() },
    trainingWeek: { findMany: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    plannedWorkout: {
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
      createMany: vi.fn(),
      findMany: vi.fn()
    },
    syncQueue: { create: vi.fn() }
  }
}))
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userReportsQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: vi.fn((definition) => definition)
}))
vi.mock('../../../server/utils/task-registry', () => ({
  registerTaskHandler: vi.fn()
}))
vi.mock('../../../server/utils/nutrition/refresh-stored-fueling', () => ({
  refreshStoredFuelingPlans: vi.fn()
}))
vi.mock('../../../server/utils/plans/recovery-need', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/plans/recovery-need')>()),
  loadRecoveryState: vi.fn(async () => ({ events: [], need: null }))
}))
vi.mock('../../../server/utils/db', () => ({ prisma: mocks.prisma }))
vi.mock('../../../server/utils/plans/replaced-plans', () => ({
  clearEndedPlans: mocks.clearEndedPlans
}))
vi.mock('../../../server/utils/planned-workout-service', () => ({
  endGeneratedWeeks: mocks.endGeneratedWeeks,
  processQueuedRemovals: mocks.processQueuedRemovals
}))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generate
}))
vi.mock('../../../server/utils/intervals-sync', () => ({
  autoUploadPlannedWorkoutToIntervalsIfEnabled: mocks.upload,
  processSyncQueueItem: mocks.processDelete
}))
vi.mock('../../../server/utils/intervals', () => ({
  isIntervalsEventId: (value: string | null) => /^\d+$/.test(value || '')
}))
vi.mock('../../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: mocks.structure,
  dispatchSavedGeneration: mocks.dispatchSaved
}))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: vi.fn().mockResolvedValue({ aiPersona: 'Coach', aiModelPreference: 'flash' })
}))
vi.mock('../../../server/utils/training-stress', () => ({
  getCurrentFitnessSummary: vi.fn().mockResolvedValue({
    ctl: 40,
    atl: 40,
    tsb: 0,
    formStatus: { description: 'Fresh' }
  })
}))
vi.mock('../../../server/utils/repositories/availabilityRepository', () => ({
  availabilityRepository: {
    getFullSchedule: vi.fn().mockResolvedValue([]),
    formatForPrompt: vi.fn().mockReturnValue('')
  }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: vi.fn().mockResolvedValue('UTC')
}))

type Workout = {
  id: string
  userId: string
  externalId: string
  trainingWeekId: string | null
  date: Date
  title: string
  type: string
  managedBy: string
  durationSec?: number
}

const workout = (dayOfWeek: number, title: string, type = 'Ride') => ({
  dayOfWeek,
  title,
  description: 'Steady endurance',
  type,
  durationMinutes: type === 'Rest' ? 0 : 60,
  tssEstimate: 40,
  intensity: 'easy'
})

type QueueItem = {
  id: string
  entityId: string
  operation: string
  status: string
  payload: { externalId: string }
  structureRevision: number | null
}

const oldWorkout = (id: string, externalId: string, extra = {}) => ({
  id,
  userId: 'user-1',
  externalId,
  managedBy: 'COACH_WATTS',
  trainingWeekId: 'old-week-1',
  date: new Date('2026-10-13T00:00:00Z'),
  type: 'Ride',
  completed: false as boolean | null,
  completionStatus: 'PENDING',
  completedWorkouts: [] as Array<{ id: string }>,
  publishTargets: [] as Array<{
    provider: string
    externalId: string | null
    createdByCoachWatts?: boolean
  }>,
  ...extra
})

describe('training block Intervals delivery and replacement cleanup (CW-751, CW-754)', () => {
  let committed: Workout[]
  let pending: Workout[]
  let inTransaction: boolean
  let failCommit: boolean
  let anchor: Workout
  let pendingQueue: QueueItem[]
  let committedQueue: QueueItem[]
  let replacedRows: ReturnType<typeof oldWorkout>[]
  /** Open sessions of the athlete in the block. */
  let ownRows: any[]
  const findOwn = (where: any) =>
    ownRows.filter(
      (row) =>
        !where.id.notIn.includes(row.id) &&
        row.completionStatus !== where.completionStatus.not &&
        row.date >= where.date.gte &&
        row.date <= where.date.lte
    )

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.upload.mockReset()
    mocks.processDelete.mockReset()
    mocks.tx.syncQueue.create.mockReset()
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-10-12T08:00:00Z'))
    inTransaction = false
    failCommit = false
    ownRows = []
    pending = []
    pendingQueue = []
    committedQueue = []
    anchor = {
      id: 'anchor-1',
      userId: 'user-1',
      externalId: '123456',
      trainingWeekId: 'old-week-1',
      date: new Date('2026-10-12T00:00:00Z'),
      title: 'Locked ride',
      type: 'Ride',
      managedBy: 'COACH_WATTS',
      durationSec: 3600
    }
    replacedRows = [
      oldWorkout('legacy', '123'),
      oldWorkout('published', 'ai-gen-old', {
        publishTargets: [
          { provider: 'garmin', externalId: '999' },
          { provider: 'intervals', externalId: '456' }
        ]
      }),
      oldWorkout(anchor.id, '321'),
      oldWorkout('user-owned', '444', { managedBy: 'USER' }),
      oldWorkout('other-block', '555', { trainingWeekId: 'other-week' }),
      oldWorkout('local', 'ai-gen-local'),
      oldWorkout('third-party', '666', { managedBy: 'GARMIN' }),
      oldWorkout('garmin-only', 'ai-gen-garmin', {
        publishTargets: [{ provider: 'garmin', externalId: '777' }]
      })
    ]
    committed = [
      anchor,
      {
        ...anchor,
        id: 'user-owned',
        externalId: 'user-owned',
        managedBy: 'USER'
      },
      {
        ...anchor,
        id: 'other-block',
        externalId: 'ai-gen-other',
        trainingWeekId: 'other'
      },
      {
        ...anchor,
        id: 'other-user',
        userId: 'user-2',
        externalId: 'ai-gen-other-user'
      }
    ]
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
      id: 'block-1',
      name: 'Base',
      type: 'BASE',
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks: 2,
      startDate: new Date('2026-10-12T00:00:00Z'),
      weeks: [1, 2].map((weekNumber) => ({
        weekNumber,
        volumeTargetMinutes: 300
      })),
      plan: {
        recoveryRhythm: 4,
        goal: { title: 'Race', events: [] },
        blocks: [{ id: 'block-1', startDate: new Date('2026-10-12T00:00:00Z'), durationWeeks: 2 }]
      }
    })
    mocks.prisma.user.findUnique.mockResolvedValue({ language: 'English' })
    mocks.prisma.report.findFirst.mockResolvedValue(null)
    mocks.prisma.event.findMany.mockResolvedValue([])
    mocks.tx.event.findMany.mockResolvedValue([])
    mocks.generate.mockResolvedValue({
      weeks: [
        {
          weekNumber: 1,
          workouts: [workout(1, 'Monday'), workout(2, 'Tuesday')]
        },
        {
          weekNumber: 2,
          workouts: [workout(1, 'Next Monday'), workout(3, 'Next Wednesday')]
        }
      ]
    })
    mocks.tx.trainingBlock.findUnique.mockResolvedValue({
      trainingPlanId: 'plan-1',
      startDate: new Date('2026-10-12T00:00:00Z'),
      durationWeeks: 2
    })
    mocks.tx.$queryRaw.mockResolvedValue([{ status: 'ACTIVE' }])
    mocks.tx.trainingWeek.findMany.mockResolvedValue([{ id: 'old-week-1' }])
    mocks.tx.trainingWeek.create.mockImplementation(async ({ data }) => ({
      ...data,
      id: `new-week-${data.weekNumber}`
    }))
    mocks.tx.plannedWorkout.createMany.mockImplementation(async ({ data }) => {
      expect(inTransaction).toBe(true)
      pending.push(
        ...data.map((row: Workout, index: number) => ({
          ...row,
          id: `created-${pending.length + index}`
        }))
      )
      return { count: data.length }
    })
    mocks.tx.plannedWorkout.findMany.mockImplementation(async ({ where, select }) => {
      expect(inTransaction).toBe(true)
      if (where.managedBy === 'USER') return findOwn(where)
      if (where.id?.in) return [anchor].filter((row) => where.id.in.includes(row.id))
      if (where.externalId) {
        return [anchor, ...pending].filter(
          (row) =>
            where.externalId.in.includes(row.externalId) && !where.type.notIn.includes(row.type)
        )
      }
      const isHistory = (row: ReturnType<typeof oldWorkout>) =>
        row.completed === true ||
        row.completionStatus === 'COMPLETED' ||
        row.completedWorkouts.length > 0 ||
        row.date < new Date(new Date().toISOString().slice(0, 10))
      if (where.OR) {
        return replacedRows.filter(
          (row) => where.trainingWeekId.in.includes(row.trainingWeekId) && isHistory(row)
        )
      }
      expect(select.publishTargets.where).toEqual({ provider: 'intervals' })
      expect(where.AND).toHaveLength(4)
      return replacedRows
        .filter((row) => !isHistory(row))
        .filter(
          (row) =>
            where.trainingWeekId.in.includes(row.trainingWeekId) &&
            !where.id.notIn.includes(row.id) &&
            row.managedBy !== 'USER'
        )
        .map((row) => ({
          ...row,
          publishTargets: row.publishTargets.filter((target) => target.provider === 'intervals')
        }))
    })
    mocks.tx.syncQueue.create.mockImplementation(async ({ data }) => {
      expect(inTransaction).toBe(true)
      const item = { ...data, id: `delete-${pendingQueue.length}` }
      pendingQueue.push(item)
      return item
    })
    mocks.tx.plannedWorkout.deleteMany.mockImplementation(async ({ where }) => {
      expect(inTransaction).toBe(true)
      const replacementRead = mocks.tx.plannedWorkout.findMany.mock.calls.find(
        ([query]) => Array.isArray(query.where.trainingWeekId?.in) && !query.where.OR
      )
      expect(replacementRead?.[0].where).toEqual(where)
      return { count: 5 }
    })
    mocks.prisma.plannedWorkout.findMany.mockImplementation(async ({ where }) => {
      if (where.managedBy === 'USER') return findOwn(where)
      if (where.id) return [anchor]
      expect(inTransaction).toBe(false)
      return committed.filter(
        (row) =>
          row.userId === where.userId &&
          where.externalId.in.includes(row.externalId) &&
          (where.type?.not !== 'Rest' || row.type !== 'Rest')
      )
    })
    mocks.prisma.$transaction.mockImplementation(async (callback) => {
      inTransaction = true
      try {
        const result = await callback(mocks.tx)
        if (failCommit) throw new Error('Transaction rolled back')
        committed.push(...pending)
        committedQueue.push(...pendingQueue)
        return result
      } finally {
        inTransaction = false
      }
    })
    mocks.upload.mockImplementation(async (row: Workout) => {
      expect(inTransaction).toBe(false)
      expect(committed).toContainEqual(row)
      return { success: true, synced: true }
    })
    mocks.processDelete.mockImplementation(async (item) => {
      expect(inTransaction).toBe(false)
      expect(committedQueue).toContainEqual(item)
      expect(item.status).toBe('PENDING')
      item.status = 'COMPLETED'
      return true
    })
    mocks.structure.mockResolvedValue({ status: 'queued' })
  })

  afterEach(() => vi.useRealTimers())

  it('clears the replaced plan and the old weekly targets when the block is saved (CW-1516)', async () => {
    const day = new Date('2026-10-14T00:00:00Z')
    mocks.clearEndedPlans.mockResolvedValueOnce({ dates: [day], queuedRemovals: 2 })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const range = { from: new Date('2026-10-12'), to: new Date('2026-10-25') }
    expect(mocks.clearEndedPlans).toHaveBeenCalledExactlyOnceWith(mocks.tx, 'user-1', range, [])
    expect(mocks.endGeneratedWeeks).toHaveBeenCalledExactlyOnceWith(
      mocks.tx,
      'user-1',
      'plan-1',
      range.from,
      range.to
    )
    expect(mocks.processQueuedRemovals).toHaveBeenCalledWith(2)
    const [, dates] = vi.mocked(refreshStoredFuelingPlans).mock.calls[0]!
    expect(dates).toContainEqual(day)
  })

  describe('sessions the athlete made or took over (CW-1519)', () => {
    const own = (id: string, date: string, values = {}) => ({
      id,
      externalId: `adhoc-${id}`,
      managedBy: 'USER',
      date: new Date(date),
      title: `Own ${id}`,
      type: 'Ride',
      category: null,
      durationSec: 3600,
      tss: 45,
      completed: false,
      completionStatus: 'PENDING',
      completedWorkouts: [],
      ...values
    })
    const createdTitles = () => pending.map((w) => w.title)
    const run = (payload = {}) =>
      runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1', ...payload })

    it('plans around an open one and tells the model', async () => {
      ownRows = [own('edited', '2026-10-13')]
      await run()
      expect(mocks.generate.mock.calls[0]![0]).toContain(
        '- 2026-10-13: Own edited (Ride, 60min) - KEEP THIS.'
      )
      expect(createdTitles()).toEqual(['Monday', 'Next Monday', 'Next Wednesday'])
    })

    it('counts its load against the week', async () => {
      ownRows = [own('long', '2026-10-17', { durationSec: 250 * 60 })]
      await run()
      const monday = pending.filter((w) => w.date < new Date('2026-10-19'))
      const minutes = monday.reduce((sum, w) => sum + w.durationSec! / 60, 0)
      expect(minutes).toBeLessThanOrEqual(300 * 1.2 - 250)
    })

    it('adds nothing beside one that was taken over during the generation', async () => {
      const answer = await mocks.generate()
      mocks.generate.mockImplementation(async () => {
        ownRows = [own('edited', '2026-10-13')]
        return answer
      })
      await run()
      expect(createdTitles()).toEqual(['Monday', 'Next Monday', 'Next Wednesday'])
    })

    it('keeps one in the plan only if it was a part of the block', async () => {
      ownRows = [own('edited', '2026-10-13'), own('separate', '2026-10-14')]
      mocks.tx.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) =>
        sql.join('').includes('"PlannedWorkout"')
          ? [{ id: 'edited', createdAt: new Date() }]
          : [{ status: 'ACTIVE' }]
      )
      await run()
      expect(mocks.tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['edited'] } },
        data: { trainingWeekId: 'new-week-1' }
      })
    })

    it.each([
      ['left out by the athlete', {}, { leftOutWorkoutIds: ['x'] }],
      ['skipped', { completionStatus: 'SKIPPED' }, {}],
      ['completed', { completed: true }, {}],
      ['a note', { type: 'Note' }, {}],
      ['a race without an event', { category: 'RACE_B' }, {}]
    ])('takes no day for one that is %s', async (_name, values, payload) => {
      ownRows = [own('x', '2026-10-13', values)]
      await run(payload)
      expect(createdTitles()).toContain('Tuesday')
    })
  })

  it('saves a load that agrees with the duration and intensity (CW-1519)', async () => {
    const answer = structuredClone(await mocks.generate())
    const [low, high] = answer.weeks[0].workouts
    Object.assign(low, { durationMinutes: 90, tssEstimate: 13 })
    Object.assign(high, { durationMinutes: 60, tssEstimate: 150 })
    mocks.generate.mockResolvedValue(answer)
    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    expect(pending.slice(0, 2)).toMatchObject([
      { durationSec: 5400, tss: 54, workIntensity: 0.6 },
      { durationSec: 3600, tss: 36, workIntensity: 0.6 }
    ])
  })

  it('leaves the replaced plan alone when the generation fails (CW-1516)', async () => {
    mocks.generate.mockRejectedValue(new Error('Model unavailable'))
    await expect(
      runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    ).rejects.toThrow('Model unavailable')
    expect(mocks.clearEndedPlans).not.toHaveBeenCalled()
    expect(mocks.processQueuedRemovals).not.toHaveBeenCalled()
  })

  it.each([
    [undefined, true],
    [true, true],
    [false, false]
  ])('logs quota usage with countsTowardQuota=%s as counted=%s', async (flag, counted) => {
    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      countsTowardQuota: flag
    })

    const calls = mocks.generate.mock.calls.map((call) => call[3])
    expect(calls[0]).toMatchObject({ usageOperation: 'weekly_plan_generation', counted })
  })

  /** What the calendar holds, whichever goal it belongs to. */
  const onCalendar = (events: Array<{ title: string; priority: string | null; date: Date }>) =>
    mocks.prisma.event.findMany.mockImplementation(async ({ where }: any) =>
      events.filter(
        ({ date, priority }) =>
          (!where.priority || priority === where.priority) &&
          (!where.date.gte || date >= where.date.gte) &&
          date < where.date.lt
      )
    )

  it('asks only for the sports of the plan, such as walking', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.plan.activityTypes = ['Walk']
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const [prompt, schema] = mocks.generate.mock.calls[0]!
    expect(prompt).toContain('map recovery sessions to a light Walk or Rest')
    expect(schema.properties.weeks.items.properties.workouts.items.properties.type.enum).toEqual([
      'Walk',
      'Rest'
    ])
  })

  it('tapers for a B race that is not part of the goal of the plan (CW-1451)', async () => {
    onCalendar([{ title: 'Tune-up', priority: 'B', date: new Date('2026-10-18T00:00:00Z') }])

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.generate.mock.calls[0]![0]).toContain(
      'Tune-up (2026-10-18): taper on 2026-10-16 and 2026-10-17.'
    )
  })

  it('gives the race priorities and a mini-taper for the B races inside the block', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    const events = [
      { title: 'Tune-up', priority: 'B', date: new Date('2026-10-18T00:00:00Z') },
      { title: 'Big day', priority: 'A', date: new Date('2026-12-20T00:00:00Z') }
    ]
    onCalendar(events)
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
      ...block,
      plan: {
        ...block.plan,
        goal: {
          title: 'Race',
          events
        }
      }
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('[Priority A] Big day')
    expect(prompt).toMatch(/Mini-Taper.*Tune-up \(2026-10-18\)/)
    expect(prompt).not.toMatch(/Mini-Taper.*Big day/)
  })

  it.each([
    ['the Monday after the block', 14, [12, 13]],
    ['the second day of the block', 1, [0]],
    ['the first day of the block', 0, []]
  ])('tapers on the days of this block before a B race on %s', async (_name, offset, taper) => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    const date = (days: number) => new Date(block.startDate.getTime() + days * 86400000)
    const events = [{ title: 'Tune-up', priority: 'B', date: date(offset) }]
    onCalendar(events)
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
      ...block,
      plan: {
        ...block.plan,
        goal: { title: 'Race', events }
      }
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const prompt = mocks.generate.mock.calls[0]![0]
    if (!taper.length) {
      expect(prompt).not.toContain('Mini-Taper')
      return
    }
    const days = taper.map((d) => date(d).toISOString().slice(0, 10)).join(' and ')
    expect(prompt).toContain(`taper on ${days}.`)
  })

  it('gives a race without priority no taper of a B race', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    const events = [{ title: 'Club run', priority: null, date: new Date('2026-10-18') }]
    onCalendar(events)
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
      ...block,
      plan: { ...block.plan, goal: { title: 'Race', events } }
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('[No priority] Club run')
    expect(prompt).not.toContain('Mini-Taper')
  })

  it('saves no session on the days of a race, also one moved there meanwhile', async () => {
    mocks.prisma.event.findMany.mockResolvedValue([
      { date: new Date('2026-10-10'), endDate: new Date('2026-10-12') }
    ])
    mocks.tx.event.findMany.mockResolvedValue([
      { date: new Date('2026-10-12') },
      { date: new Date('2026-10-21T12:00:00Z') }
    ])

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('(race days, NO workouts: 2026-10-12)')
    expect(prompt).not.toContain('Monday (2026-10-12)')
    expect(
      mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) =>
        data.map((row: Workout) => row.title)
      )
    ).toEqual(['Tuesday', 'Next Monday'])
  })

  it('saves no session on a day the athlete closed during the generation', async () => {
    const { availabilityRepository } =
      await import('../../../server/utils/repositories/availabilityRepository')
    vi.mocked(availabilityRepository.getFullSchedule)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { dayOfWeek: 1, slots: [], morning: false, afternoon: false, evening: false }
      ] as any)

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(createdWorkouts().map((w) => w.title)).toEqual(['Tuesday', 'Next Wednesday'])
  })

  it.each([{ status: 'DRAFT' }, { status: 'ACTIVE', isTemplate: true }])(
    'saves nothing for a plan that is not on the calendar: %o',
    async (plan) => {
      mocks.tx.$queryRaw.mockResolvedValue([plan])
      const run = () => runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

      await expect(run()).resolves.toMatchObject({ skipped: true })
      expect(mocks.generate).toHaveBeenCalledOnce()

      const block = await mocks.prisma.trainingBlock.findUnique()
      Object.assign(block.plan, plan)
      await expect(run()).resolves.toMatchObject({ skipped: true })
      expect(mocks.generate).toHaveBeenCalledOnce()
      expect(mocks.tx.plannedWorkout.createMany).not.toHaveBeenCalled()
      expect(mocks.tx.plannedWorkout.deleteMany).not.toHaveBeenCalled()
    }
  )

  it('keeps yesterday when the generation runs past midnight', async () => {
    vi.setSystemTime(new Date('2026-10-13T23:59:00Z'))
    replacedRows = [
      oldWorkout('tuesday', '101', { date: new Date('2026-10-13') }),
      oldWorkout('thursday', '102', { date: new Date('2026-10-15') })
    ]
    const { weeks } = await mocks.generate()
    weeks[0].workouts.push(workout(5, 'Friday'))
    mocks.generate.mockImplementation(async () => {
      vi.setSystemTime(new Date('2026-10-14T00:01:00Z'))
      return { weeks }
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(committedQueue.map((item) => item.entityId)).toEqual(['thursday'])
    expect(createdWorkouts().map((w) => w.title)).toEqual([
      'Friday',
      'Next Monday',
      'Next Wednesday'
    ])
    const [{ where }] = mocks.tx.plannedWorkout.deleteMany.mock.calls[0]!
    expect(where.AND).toContainEqual({ date: { gte: new Date('2026-10-14') } })
  })

  it('keeps a race and a session that the athlete moved during the generation', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    replacedRows = ['race', 'imported-race', 'moved', 'other'].map((id, index) =>
      oldWorkout(id, `10${index}`, { date: new Date(`2026-10-1${3 + index}`) })
    )
    block.weeks[0].workouts = replacedRows.map(({ id, date }) => ({ id, date }))
    Object.assign(replacedRows[0]!, { category: 'RACE_A', managedBy: 'USER' })
    Object.assign(replacedRows[2]!, { date: new Date('2026-10-19') })
    mocks.tx.event.findMany.mockImplementation(async ({ where }: any) =>
      where.externalId ? [{ externalId: '101' }] : []
    )
    const read = mocks.tx.plannedWorkout.findMany.getMockImplementation()!
    mocks.tx.plannedWorkout.findMany.mockImplementation(async (query) =>
      query.where.id?.in
        ? replacedRows.filter(({ id }) => query.where.id.in.includes(id))
        : read(query)
    )

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(committedQueue.map((item) => item.entityId)).toEqual(['other'])
    // The days of the kept ones get no other session.
    expect(createdWorkouts().map((w) => w.title)).toEqual(['Monday', 'Next Wednesday'])
    expect(mocks.tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['moved'] } },
      data: { trainingWeekId: 'new-week-2' }
    })
  })

  it.each([
    ['still runs', 0, []],
    ['timed out', 3 * 60 * 60 * 1000, ['adjusted']]
  ])('keeps a session whose adjustment %s', async (_name, age, removed) => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    replacedRows = [
      oldWorkout('adjusted', '100', {
        structureGenerationRuns: [{ startedAt: null, createdAt: new Date(Date.now() - age) }]
      })
    ]
    block.weeks[0].workouts = replacedRows.map(({ id, date }) => ({ id, date }))
    const read = mocks.tx.plannedWorkout.findMany.getMockImplementation()!
    mocks.tx.plannedWorkout.findMany.mockImplementation(async (query) =>
      query.where.id?.in
        ? replacedRows.filter(({ id }) => query.where.id.in.includes(id))
        : read(query)
    )

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(committedQueue.map((item) => item.entityId)).toEqual(removed)
    expect(createdWorkouts().some((w) => w.title === 'Tuesday')).toBe(removed.length > 0)
  })

  it('keeps a session that was moved in from another block during the generation', async () => {
    replacedRows = ['moved-in', 'other-run'].map((id, index) =>
      oldWorkout(id, `10${index}`, { date: new Date(`2026-10-1${3 + index}`) })
    )
    mocks.tx.$queryRaw.mockImplementation(async ([sql]: any) =>
      sql.includes('"PlannedWorkout"')
        ? [
            { id: 'moved-in', createdAt: new Date('2026-10-01') },
            // Another run made this one after the block was read.
            { id: 'other-run', createdAt: new Date('2026-10-12T08:01:00Z') }
          ]
        : [{ status: 'ACTIVE' }]
    )
    const read = mocks.tx.plannedWorkout.findMany.getMockImplementation()!
    mocks.tx.plannedWorkout.findMany.mockImplementation(async (query) =>
      query.where.id?.in
        ? replacedRows.filter(({ id }) => query.where.id.in.includes(id))
        : read(query)
    )

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(committedQueue.map((item) => item.entityId)).toEqual(['other-run'])
    expect(createdWorkouts().map((w) => w.title)).not.toContain('Tuesday')
  })

  describe('volume next to what was moved into a week meanwhile (CW-1479)', () => {
    const generateWith = async (movedIn: object) => {
      const block = await mocks.prisma.trainingBlock.findUnique()
      block.weeks[0].volumeTargetMinutes = 120
      mocks.tx.trainingWeek.findMany.mockResolvedValue([
        { id: 'old-week-1', weekNumber: 1, volumeTargetMinutes: 120 }
      ])
      replacedRows = [
        oldWorkout('moved-in', '100', {
          date: new Date('2026-10-14'),
          durationSec: 120 * 60,
          ...movedIn
        })
      ]
      mocks.tx.$queryRaw.mockImplementation(async ([sql]: any) =>
        sql.includes('"PlannedWorkout"')
          ? [{ id: 'moved-in', createdAt: new Date('2026-10-01') }]
          : [{ status: 'ACTIVE' }]
      )
      const read = mocks.tx.plannedWorkout.findMany.getMockImplementation()!
      mocks.tx.plannedWorkout.findMany.mockImplementation(async (query) =>
        query.where.id?.in
          ? replacedRows.filter(({ id }) => query.where.id.in.includes(id))
          : read(query)
      )
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
      return createdWorkouts()
        .filter((w) => w.date < new Date('2026-10-19'))
        .reduce((sum, w) => sum + (w.durationSec ?? 0) / 60, 0)
    }

    it('fits the sessions into what a moved session leaves of the target', async () => {
      expect(await generateWith({})).toBeLessThanOrEqual(120 * 1.2 - 120)
    })

    it('leaves them as they are next to a race', async () => {
      mocks.tx.event.findMany.mockImplementation(async ({ where }: any) =>
        where.externalId ? [{ externalId: '100' }] : []
      )
      expect(await generateWith({ category: 'RACE_A' })).toBe(120)
    })

    it('counts a race that was copied from a plan template like any session', async () => {
      expect(await generateWith({ category: 'RACE_A' })).toBeLessThan(120)
    })
  })

  describe('another attempt of a run (CW-1479)', () => {
    const run = () =>
      runGenerateTrainingBlock({
        userId: 'user-1',
        blockId: 'block-1',
        triggerStructureForWeekNumber: 1,
        requestedAt: '2026-10-12T07:59:00.000Z'
      })
    const savedWeeks = () =>
      mocks.tx.trainingWeek.create.mock.calls.map(([{ data }]) => ({
        id: data.id,
        weekNumber: data.weekNumber,
        volumeTargetMinutes: 300
      }))

    it('only finishes what an earlier attempt has saved', async () => {
      await run()
      const weeks = savedWeeks()
      expect(new Set(weeks.map(({ id }) => id)).size).toBe(2)
      const block = await mocks.prisma.trainingBlock.findUnique()
      mocks.prisma.trainingBlock.findUnique.mockResolvedValue({ ...block, weeks })
      for (const mock of [mocks.generate, mocks.prisma.$transaction, mocks.structure]) {
        mock.mockClear()
      }
      mocks.upload.mockReset()
      mocks.prisma.plannedWorkout.findMany.mockImplementation(async ({ where }) => {
        if (where.OR) return [{ externalId: 'ai-gen-local' }]
        if (where.trainingWeekId) return [{ id: `open-of-${where.trainingWeekId}` }]
        return where.externalId.in.map((externalId: string) => ({ id: 'local', externalId }))
      })

      await expect(run()).resolves.toMatchObject({ success: true, blockId: 'block-1' })

      expect(mocks.generate).not.toHaveBeenCalled()
      expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
      expect(mocks.upload.mock.calls).toEqual([[{ id: 'local', externalId: 'ai-gen-local' }]])
      expect(mocks.structure).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ plannedWorkoutId: `open-of-${weeks[0]!.id}` })
      )
    })

    it('starts the job of a structure run that an earlier attempt only saved', async () => {
      await run()
      const weeks = savedWeeks()
      const block = await mocks.prisma.trainingBlock.findUnique()
      mocks.prisma.trainingBlock.findUnique.mockResolvedValue({ ...block, weeks })
      mocks.prisma.plannedWorkout.findMany.mockResolvedValue([])
      const saved = { id: 'run-1', idempotencyKey: 'key-1' }
      mocks.prisma.workoutStructureGenerationRun.findMany.mockResolvedValueOnce([saved])

      await run()

      expect(mocks.dispatchSaved).toHaveBeenCalledExactlyOnceWith('user-1', saved)
      expect(mocks.prisma.workoutStructureGenerationRun.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'PENDING',
            triggerRunId: null,
            plannedWorkout: { trainingWeekId: { in: weeks.map(({ id }) => id) } }
          })
        })
      )
    })

    it('only finishes a saved block whose first week was removed since', async () => {
      await run()
      const [, second] = savedWeeks()
      const block = await mocks.prisma.trainingBlock.findUnique()
      mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
        ...block,
        durationWeeks: 1,
        weeks: [{ ...second!, weekNumber: 1 }]
      })
      mocks.generate.mockClear()
      mocks.prisma.plannedWorkout.findMany.mockResolvedValue([])

      await expect(run()).resolves.toMatchObject({ success: true, blockId: 'block-1' })
      expect(mocks.generate).not.toHaveBeenCalled()
    })

    it('saves nothing when another attempt saved the block during its generation', async () => {
      await run()
      mocks.tx.trainingWeek.findMany.mockResolvedValue(savedWeeks())
      mocks.tx.plannedWorkout.deleteMany.mockClear()

      await expect(run()).resolves.toMatchObject({ skipped: true })
      expect(mocks.tx.plannedWorkout.deleteMany).not.toHaveBeenCalled()
    })
  })

  it('saves no session on a sick or injured day', async () => {
    const note = {
      category: 'SICK',
      title: 'Flu',
      startDate: new Date('2026-10-12'),
      endDate: null
    }
    mocks.prisma.calendarNote.findMany.mockResolvedValueOnce([note] as never)
    mocks.tx.calendarNote.findMany.mockResolvedValueOnce([note] as never)

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('- SICK, 2026-10-12: Flu')
    expect(prompt).not.toContain('Monday (2026-10-12)')
    const saved = mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) => data)
    expect(saved.map((row: Workout) => row.date.toISOString().slice(0, 10))).not.toContain(
      '2026-10-12'
    )
  })

  it('keeps week targets that changed during the generation', async () => {
    mocks.tx.trainingWeek.findMany.mockResolvedValue([
      {
        id: 'old-week-1',
        weekNumber: 1,
        volumeTargetMinutes: 360,
        tssTarget: 310,
        isRecovery: false
      },
      {
        id: 'old-week-2',
        weekNumber: 2,
        volumeTargetMinutes: 216,
        tssTarget: 180,
        isRecovery: true
      }
    ])

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.tx.trainingWeek.create.mock.calls.map(([{ data }]) => data)).toMatchObject([
      { volumeTargetMinutes: 360, tssTarget: 310, isRecovery: false },
      { volumeTargetMinutes: 216, tssTarget: 180, isRecovery: true }
    ])
  })

  describe('edits of a week during the generation (CW-1413)', () => {
    const run = async (edited: Record<string, unknown>, stored = {}) => {
      const before = {
        volumeTargetMinutes: 300,
        tssTarget: 250,
        isRecovery: false,
        focusKey: 'TEMPO',
        focusLabel: 'Tempo',
        focus: 'Tempo',
        ...stored
      }
      const block = await mocks.prisma.trainingBlock.findUnique()
      mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
        ...block,
        weeks: [1, 2].map((weekNumber) => ({ ...before, weekNumber }))
      })
      mocks.generate.mockResolvedValue({
        weeks: [1, 2].map((weekNumber) => ({
          weekNumber,
          focus_key: 'THRESHOLD',
          focus_label: 'Threshold week',
          workouts: [workout(2, 'Tuesday'), workout(3, 'Wednesday'), workout(4, 'Thursday')]
        }))
      })
      mocks.tx.trainingWeek.findMany.mockResolvedValue([
        { ...before, id: 'old-week-1', weekNumber: 1, ...edited },
        { ...before, id: 'old-week-2', weekNumber: 2 }
      ])
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
      const minutes = (week: string) =>
        pending
          .filter((row) => row.trainingWeekId === week)
          .reduce((sum, row) => sum + row.durationSec! / 60, 0)
      return {
        weeks: mocks.tx.trainingWeek.create.mock.calls.map(([{ data }]) => data),
        minutes: [minutes('new-week-1'), minutes('new-week-2')]
      }
    }

    it('keeps the focus the athlete chose', async () => {
      const { weeks } = await run({
        focusKey: 'RECOVERY',
        focusLabel: 'Recovery',
        isRecovery: true
      })
      expect(weeks).toMatchObject([
        { focusKey: 'RECOVERY', focusLabel: 'Recovery', focus: 'Tempo', isRecovery: true },
        { focusKey: 'THRESHOLD', focusLabel: 'Threshold week' }
      ])
    })

    it('keeps the chosen focus in a later generation too (CW-1516)', async () => {
      const chosen = { focusKey: 'RECOVERY', focusLabel: 'Recovery', focus: 'Tempo' }
      const { weeks } = await run(chosen, chosen)
      expect(weeks).toMatchObject([chosen, chosen])
    })

    it('keeps the texts of a week that is over (CW-1516)', async () => {
      vi.setSystemTime(new Date('2026-10-20T08:00:00Z'))
      const { weeks } = await run({ explanation: 'What was done.' })
      expect(weeks).toMatchObject([
        { focusKey: 'TEMPO', focusLabel: 'Tempo', focus: 'Tempo', explanation: 'What was done.' },
        { focusKey: 'THRESHOLD', explanation: 'Weekly progression.' }
      ])
    })

    it('rejects a block when even the shortest session exceeds the revised load limit', async () => {
      await expect(run({ tssTarget: 5, updatedAt: new Date('2027-01-02') })).rejects.toThrow(
        'do not fit the weekly targets'
      )
      expect(mocks.tx.trainingWeek.create).not.toHaveBeenCalled()
    })

    it('fits the sessions to a target that was reduced', async () => {
      const { minutes } = await run({ volumeTargetMinutes: 90, tssTarget: 75 })
      expect(minutes[0]).toBeLessThanOrEqual(90 * 1.2)
      expect(minutes[1]).toBe(180)
    })
  })

  it.each([
    ['Pounds', 'Weight: 160.0 lbs'],
    ['Kilograms', 'Weight: 72.6 kg']
  ])('gives the newest weight in %s (CW-1413)', async (weightUnits, expected) => {
    mocks.prisma.user.findUnique.mockResolvedValue({ weight: 80, weightUnits })
    mocks.prisma.bodyMeasurementEntry.findFirst.mockResolvedValueOnce({
      value: 72.57,
      source: 'withings',
      recordedAt: new Date('2026-10-10T07:00:00Z')
    })
    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    expect(mocks.generate.mock.calls[0]![0]).toContain(expected)
  })

  it('counts missing estimates when saving the load of a week without a target', async () => {
    const answer = await mocks.generate()
    delete answer.weeks[0].workouts[1].tssEstimate
    answer.weeks[1].workouts[1].tssEstimate = 0
    mocks.generate.mockClear()
    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    expect(mocks.tx.trainingWeek.create.mock.calls.map(([{ data }]) => data.tssTarget)).toEqual([
      // A zero contradicts an easy hour, which brings 36.
      90, 76
    ])
  })

  it('keeps a week target of zero', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.weeks[0].tssTarget = 0
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)
    mocks.tx.trainingWeek.findMany.mockResolvedValue([
      { id: 'old-week-1', weekNumber: 1, volumeTargetMinutes: 0, tssTarget: 0, isRecovery: true }
    ])

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.tx.trainingWeek.create.mock.calls[0]![0].data).toMatchObject({
      volumeTargetMinutes: 0,
      tssTarget: 0
    })
  })

  const createdWorkouts = () =>
    mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) => data)

  it('generates a block of a plan without a goal from the plan itself (CW-1381)', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.plan.goal = null
    block.plan.name = 'Sweet Spot Builder'
    block.plan.description = 'Raise threshold power'
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('Plan Name: Sweet Spot Builder')
    expect(prompt).toContain('Plan Description: Raise threshold power')
    expect(prompt).not.toContain('Primary Event Date')
    expect(createdWorkouts()).toHaveLength(4)
  })

  it('creates no session in a week set to 0 hours, also after the answer (CW-1381)', async () => {
    mocks.tx.trainingWeek.findMany.mockResolvedValue([
      { id: 'old-week-1', weekNumber: 1, volumeTargetMinutes: 300, tssTarget: 200 },
      // Set to 0 while the model was answering
      { id: 'old-week-2', weekNumber: 2, volumeTargetMinutes: 0, tssTarget: 0 }
    ])

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(createdWorkouts().map((w) => w.title)).toEqual(['Monday', 'Tuesday'])
  })

  it('tells the model about a week off and does not require an answer for it (CW-1381)', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    Object.assign(block.weeks[1], { volumeTargetMinutes: 0, tssTarget: 0 })
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)
    mocks.generate.mockResolvedValue({
      weeks: [{ weekNumber: 1, workouts: [workout(1, 'Monday')] }]
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.generate).toHaveBeenCalledOnce()
    expect(mocks.generate.mock.calls[0]![0]).toContain('the athlete takes this week off')
  })

  it('starts a session in the slot when the default time is outside it (CW-1381)', async () => {
    const { availabilityRepository } =
      await import('../../../server/utils/repositories/availabilityRepository')
    const schedule = [{ dayOfWeek: 2, slots: [{ startTime: '18:00', duration: 60 }] }] as any
    vi.mocked(availabilityRepository.getFullSchedule)
      .mockResolvedValueOnce(schedule)
      .mockResolvedValueOnce(schedule)
    mocks.prisma.user.findUnique.mockResolvedValue({ defaultWorkoutStartTime: '07:00' })
    const read = mocks.tx.plannedWorkout.findMany.getMockImplementation()!
    mocks.tx.plannedWorkout.findMany.mockImplementation(async (query) =>
      query.where.userId && query.where.date ? [] : read(query)
    )

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(createdWorkouts().map((w) => [w.title, w.startTime])).toEqual([
      // It is Monday, 08:00
      ['Monday', '08:00'],
      ['Tuesday', '18:00'],
      ['Next Monday', '07:00'],
      ['Next Wednesday', '07:00']
    ])
  })

  it('keeps the full volume of an older week with a stale load target', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    const target = { volumeTargetMinutes: 600, tssTarget: 200, updatedAt: new Date('2026-10-01') }
    Object.assign(block.weeks[0], target)
    mocks.tx.trainingWeek.findMany.mockResolvedValue([
      { ...target, id: 'old-week-1', weekNumber: 1 }
    ])
    const answer = await mocks.generate()
    answer.weeks[0].workouts = [1, 2, 3, 4, 5].map((day) => ({
      ...workout(day, 'Ride'),
      durationMinutes: 120,
      tssEstimate: undefined
    }))
    mocks.generate.mockClear()
    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    const rides = createdWorkouts().filter((w) => w.title === 'Ride')
    expect(rides.reduce((sum, w) => sum + w.durationSec, 0)).toBe(600 * 60)
    expect(mocks.tx.trainingWeek.create.mock.calls[0]![0].data.tssTarget).toBe(500)
  })

  it('lets the longest run grow by 15 minutes a week (CW-1534)', async () => {
    mocks.prisma.workout.findMany.mockResolvedValueOnce([
      { type: 'Run', date: new Date('2026-10-06T08:00:00Z'), durationSec: 4200, tss: 60 }
    ])
    const long = { ...workout(6, 'Long run', 'Run'), durationMinutes: 180 }
    mocks.generate.mockResolvedValue({
      weeks: [1, 2].map((weekNumber) => ({ weekNumber, workouts: [workout(2, 'Easy'), long] }))
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.generate.mock.calls[1]![0]).toContain('no run may last longer than 85 minutes')
    const runs = mocks.tx.plannedWorkout.createMany.mock.calls
      .flatMap(([{ data }]) => data)
      .filter((row: Workout) => row.type === 'Run')
    expect(runs.map((row: Workout) => row.durationSec! / 60)).toEqual([85, 100])
  })

  describe('after a break (CW-1534)', () => {
    const target = { volumeTargetMinutes: 600, tssTarget: 500, updatedAt: new Date('2027-01-02') }
    const ride = (durationMinutes: number, tssEstimate: number) => (day: number) => ({
      ...workout(day, 'Ride'),
      durationMinutes,
      tssEstimate
    })
    const answer = (session: ReturnType<typeof ride>) =>
      mocks.generate.mockResolvedValue({
        weeks: [1, 2].map((weekNumber) => ({ weekNumber, workouts: [2, 3, 5, 6].map(session) }))
      })
    const storedWeeks = (values = {}) =>
      mocks.tx.trainingWeek.findMany.mockResolvedValue(
        [1, 2].map((weekNumber) => ({
          ...target,
          id: `old-week-${weekNumber}`,
          weekNumber,
          ...values
        }))
      )
    const totals = (field: 'durationSec' | 'tss') =>
      mocks.tx.plannedWorkout.createMany.mock.calls.map(([{ data }]) =>
        data.reduce((sum: number, row: any) => sum + row[field], 0)
      )
    beforeEach(async () => {
      mocks.prisma.workout.findMany.mockResolvedValueOnce(
        [21, 28, 35, 42].map((days) => ({
          type: 'Ride',
          date: new Date(Date.parse('2026-10-12T08:00:00Z') - days * 86400000),
          durationSec: 36000,
          tss: 500
        }))
      )
      const read = mocks.prisma.plannedWorkout.findMany.getMockImplementation()!
      mocks.prisma.plannedWorkout.findMany.mockImplementation(async (query) =>
        query.where.completed === true ? [] : read(query)
      )
      const block = await mocks.prisma.trainingBlock.findUnique()
      for (const week of block.weeks) Object.assign(week, target)
      mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)
    })

    it('puts recovery first in the coming week only (CW-1635)', async () => {
      vi.mocked(loadRecoveryState).mockResolvedValueOnce({
        events: [],
        need: { reason: 'a recent illness', share: 0.6, isRestFine: true }
      } as any)
      mocks.prisma.workout.findMany.mockReset().mockResolvedValue(
        [2, 9, 16, 23].map((days) => ({
          type: 'Ride',
          date: new Date(Date.parse('2026-10-12T08:00:00Z') - days * 86400000),
          durationSec: 36000,
          tss: 500
        }))
      )
      storedWeeks()
      answer(ride(150, 120))
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

      const prompt = mocks.generate.mock.calls[0]![0]
      expect(prompt).toContain('Week 1: 360 mins (TSS ~300) - lighter, RECOVERY FIRST')
      expect(prompt).toMatch(/Week 2: 600 mins \(TSS ~500\)\n/)
      expect(prompt).toContain('RECOVERY FIRST in week 1, because of a recent illness')
      expect(prompt).not.toContain('BACK AFTER A BREAK')
      expect(totals('durationSec')[0]).toBeLessThanOrEqual(400 * 60)
    })

    it('keeps the sessions of a week that only gets rest in high fatigue (CW-1635)', async () => {
      vi.mocked(loadRecoveryState).mockResolvedValueOnce({
        events: [],
        need: { reason: 'high fatigue', share: 0.7, isRestFine: false }
      } as any)
      storedWeeks()
      replacedRows = [oldWorkout('kept', '100', { date: new Date('2026-10-14') })]
      mocks.generate.mockResolvedValue({
        weeks: [
          { weekNumber: 1, workouts: [2, 3].map((day) => workout(day, 'Rest', 'Rest')) },
          { weekNumber: 2, workouts: [2, 3, 5].map(ride(150, 120)) }
        ]
      })
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

      const prompts = mocks.generate.mock.calls.map(([text]) => text)
      expect(prompts.some((text) => text.includes('no training session'))).toBe(true)
      const saved = mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) => data)
      expect(committedQueue).toEqual([])
      expect(saved.length).toBeGreaterThan(0)
      expect(saved.every((row: any) => row.date >= new Date('2026-10-19'))).toBe(true)
    })

    it('takes an empty week for an answer while the athlete is ill (CW-1635)', async () => {
      vi.mocked(loadRecoveryState).mockResolvedValueOnce({
        events: [],
        need: { reason: 'a recent illness', share: 0.6, isRestFine: true }
      } as any)
      storedWeeks()
      replacedRows = [oldWorkout('replaced', '100', { date: new Date('2026-10-14') })]
      mocks.generate.mockResolvedValue({
        weeks: [
          { weekNumber: 1, workouts: [] },
          { weekNumber: 2, workouts: [2, 3, 5].map(ride(150, 120)) }
        ]
      })
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

      const prompts = mocks.generate.mock.calls.map(([text]) => text)
      expect(prompts.some((text) => text.includes('no training session'))).toBe(false)
      const saved = mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) => data)
      expect(committedQueue.map((item) => item.entityId)).toEqual(['replaced'])
      expect(saved.length).toBeGreaterThan(0)
      expect(saved.every((row: any) => row.date >= new Date('2026-10-19'))).toBe(true)
    })

    it('starts below the plan and builds up again', async () => {
      storedWeeks()
      answer(ride(150, 120))
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

      const [prompt, feedback] = mocks.generate.mock.calls.map(([text]) => text)
      expect(prompt).toContain('Week 1: 360 mins (TSS ~300) - lighter after a break')
      expect(prompt).toContain('Week 2: 468 mins (TSS ~390) - lighter after a break')
      expect(prompt).toContain('BACK AFTER A BREAK')
      expect(feedback).toContain('the volume target is 360 minutes')
      expect(totals('durationSec')[0]).toBeLessThanOrEqual(400 * 60)
      expect(totals('durationSec')[1]).toBeLessThanOrEqual(520 * 60)
      // The plan itself keeps its targets.
      expect(mocks.tx.trainingWeek.create.mock.calls[0]![0].data.volumeTargetMinutes).toBe(600)
    })

    it('also lowers a target that changes while the model answers', async () => {
      storedWeeks({ tssTarget: 200 })
      answer(ride(90, 75))
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
      expect(totals('tss')[0]).toBeLessThanOrEqual(180)
      expect(totals('tss')[0]).toBeGreaterThan(150)
    })
  })

  it('asks again when a week exceeds its TSS target', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.weeks[0].tssTarget = 40
    block.weeks[0].updatedAt = new Date('2027-01-02')
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.generate.mock.calls[1]![0]).toContain('TSS')
  })

  it.each([
    ['moved', { startDate: new Date('2026-10-19T00:00:00Z'), durationWeeks: 2 }],
    ['resized', { startDate: new Date('2026-10-12T00:00:00Z'), durationWeeks: 3 }]
  ])('replaces nothing in a block that was %s meanwhile', async (_name, changed) => {
    mocks.tx.trainingBlock.findUnique.mockResolvedValue({ trainingPlanId: 'plan-1', ...changed })

    await expect(
      runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    ).rejects.toThrow('changed during its generation')

    expect(mocks.tx.trainingWeek.deleteMany).not.toHaveBeenCalled()
    expect(mocks.tx.plannedWorkout.deleteMany).not.toHaveBeenCalled()
  })

  it('keeps the existing workouts when the answer lacks a week twice', async () => {
    mocks.generate.mockResolvedValue({
      weeks: [{ weekNumber: 1, workouts: [workout(1, 'Monday')] }]
    })

    await expect(
      runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    ).rejects.toThrow('week 2')

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.generate.mock.calls[1]![0]).toContain('week 2 was missing')
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it.each([
    ['no sessions', []],
    ['only days that do not exist', [workout(7, 'Sunday')]]
  ])('keeps the existing workouts when a week has %s twice', async (_name, workouts) => {
    mocks.generate.mockResolvedValue({
      weeks: [
        { weekNumber: 1, workouts: [workout(1, 'Monday')] },
        { weekNumber: 2, workouts }
      ]
    })

    await expect(
      runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    ).rejects.toThrow('week 2')

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  describe('a week that would lose its sessions (CW-1538)', () => {
    const answer = (workouts: any[]) => ({
      weeks: [
        { weekNumber: 1, workouts },
        { weekNumber: 2, workouts: [workout(1, 'Next Monday')] }
      ]
    })
    const setInstructions = async (customInstructions: string) => {
      const block = await mocks.prisma.trainingBlock.findUnique()
      block.plan.customInstructions = customInstructions
    }
    const run = () => runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    const deletedIds = () => {
      const [{ where }] = mocks.tx.plannedWorkout.deleteMany.mock.calls[0]!
      return replacedRows.map(({ id }) => id).filter((id) => !where.id.notIn.includes(id))
    }

    it.each([[[]], [[workout(2, 'Rest', 'Rest')]]])(
      'is not emptied because of instructions about something else: %j',
      async (workouts) => {
        await setInstructions('Use flat routes.')
        mocks.generate.mockResolvedValue(answer(workouts))

        await expect(run()).rejects.toThrow('week 1')
        expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
      }
    )

    it('is emptied when the athlete asked for a week of rest', async () => {
      await setInstructions('Use flat routes. Week 1 is a rest week.')
      mocks.generate.mockResolvedValue(answer([]))
      replacedRows = [oldWorkout('tuesday', '101')]

      await run()

      expect(deletedIds()).toEqual(['tuesday'])
      expect(createdWorkouts().map((w) => w.title)).toEqual(['Next Monday'])
    })

    it('keeps its sessions when the answer for its last days is empty', async () => {
      vi.setSystemTime(new Date('2026-10-17T08:00:00Z'))
      mocks.generate.mockResolvedValue(answer([]))
      replacedRows = [
        oldWorkout('sunday', '101', { date: new Date('2026-10-18') }),
        oldWorkout('next-tuesday', '102', { date: new Date('2026-10-20') })
      ]

      await run()

      expect(deletedIds()).toEqual(['next-tuesday'])
      expect(committedQueue.map((item) => item.entityId)).toEqual(['next-tuesday'])
      expect(mocks.tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['sunday'] } },
        data: { trainingWeekId: 'new-week-1' }
      })
    })

    const adjusting = () => [{ startedAt: null, createdAt: new Date() }]
    const seeAdjusted = async (runs: any[]) => {
      replacedRows = [
        oldWorkout('monday', '100', { date: new Date('2026-10-12'), durationSec: 2400 }),
        oldWorkout('tuesday', '101'),
        oldWorkout('thursday', '102', { date: new Date('2026-10-15') })
      ]
      const block = await mocks.prisma.trainingBlock.findUnique()
      block.weeks[0].workouts = replacedRows.map(({ id, date }) => ({
        id,
        date,
        structureGenerationRuns: id === 'monday' ? runs : []
      }))
      const byId = (query: any) => replacedRows.filter(({ id }) => query.where.id.in.includes(id))
      const readTx = mocks.tx.plannedWorkout.findMany.getMockImplementation()!
      mocks.tx.plannedWorkout.findMany.mockImplementation(async (query) =>
        query.where.id?.in
          ? byId(query).map((w) => ({
              ...w,
              structureGenerationRuns: w.id === 'monday' ? adjusting() : []
            }))
          : readTx(query)
      )
      const read = mocks.prisma.plannedWorkout.findMany.getMockImplementation()!
      mocks.prisma.plannedWorkout.findMany.mockImplementation(async (query) =>
        query.where.id?.in ? byId(query) : read(query)
      )
    }

    it('counts no session on the day of one that is being adjusted', async () => {
      await seeAdjusted(adjusting())
      mocks.generate.mockResolvedValue(answer([workout(1, 'Monday')]))

      await expect(run()).rejects.toThrow('week 1')
      expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
    })

    it('keeps the others when the adjustment starts during the generation', async () => {
      await seeAdjusted([])
      mocks.generate.mockResolvedValue(answer([workout(1, 'Monday')]))

      await run()

      expect(deletedIds()).toEqual([])
      expect(committedQueue).toEqual([])
      expect(createdWorkouts().map((w) => w.title)).toEqual(['Next Monday'])
    })
  })

  it('accepts no sessions on the last days before a Monday', async () => {
    vi.setSystemTime(new Date('2026-10-18T08:00:00Z'))
    mocks.generate.mockResolvedValue({
      weeks: [
        { weekNumber: 1, workouts: [] },
        { weekNumber: 2, workouts: [workout(1, 'Next Monday')] }
      ]
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(createdWorkouts().map((w) => w.title)).toEqual(['Next Monday'])
  })

  it.each([
    ['PENDING', 60],
    ['COMPLETED', 40]
  ])('counts a locked session of a past day that is %s', async (completionStatus, minutes) => {
    vi.setSystemTime(new Date('2026-10-13T08:00:00Z'))
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.weeks[0].volumeTargetMinutes = 90
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)
    Object.assign(anchor, { completionStatus })

    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      anchorWorkoutIds: [anchor.id]
    })

    const tuesday = createdWorkouts().find((w) => w.title === 'Tuesday')
    expect(tuesday!.durationSec).toBe(minutes * 60)
  })

  it.each([{ type: 'Note' }, { category: 'Note' }])(
    'plans a session on the day of a note that stays: %j (CW-1505)',
    async (note) => {
      Object.assign(anchor, note)

      await runGenerateTrainingBlock({
        userId: 'user-1',
        blockId: 'block-1',
        anchorWorkoutIds: [anchor.id]
      })

      expect(createdWorkouts().map((w) => w.title)).toContain('Monday')
      expect(mocks.generate.mock.calls[0]![0]).not.toContain(anchor.title)
      expect(mocks.tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
        where: { id: { in: [anchor.id] } },
        data: { trainingWeekId: 'new-week-1' }
      })
    }
  )

  it('leaves room for a locked session in the volume of the week', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.weeks[0].volumeTargetMinutes = 90
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)

    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      anchorWorkoutIds: [anchor.id]
    })

    // The locked ride on Monday takes 60 of the 90 minutes.
    const tuesday = createdWorkouts().find((w) => w.title === 'Tuesday')
    expect(tuesday).toMatchObject({ durationSec: 40 * 60, tss: 27 })
  })

  it('counts what was recorded for a locked session against the week', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.weeks[0].volumeTargetMinutes = 180
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)
    Object.assign(anchor, {
      completed: true,
      completedWorkouts: [{ durationSec: 170 * 60, tss: 100 }]
    })

    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      anchorWorkoutIds: [anchor.id]
    })

    // 60 planned minutes would leave room for the 60 of Tuesday, 170 recorded ones do not.
    const tuesday = createdWorkouts().find((w) => w.title === 'Tuesday')
    expect(tuesday!.durationSec).toBeLessThan(60 * 60)
  })

  it('queues no removal for a workout the athlete takes over before the replacement', async () => {
    const legacy = replacedRows.find((row) => row.id === 'legacy')!
    mocks.tx.$queryRaw.mockImplementation(async (sql: TemplateStringsArray) => {
      // The lock waits for the athlete's edit.
      if (sql.join('?').includes('"PlannedWorkout"')) legacy.managedBy = 'USER'
      return [{ status: 'ACTIVE' }]
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(legacy.managedBy).toBe('USER')
    expect(committedQueue.map((item) => item.entityId)).not.toContain('legacy')
  })

  describe('prompt about the goal and the athlete (CW-1428)', () => {
    const promptFor = async (plan: object) => {
      const block = await mocks.prisma.trainingBlock.findUnique()
      mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
        ...block,
        plan: { ...block.plan, ...plan }
      })
      await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
      return mocks.generate.mock.calls[0]![0] as string
    }

    it('includes what the athlete wrote about themselves', async () => {
      vi.mocked(getUserAiSettings).mockResolvedValueOnce({
        aiPersona: 'Coach',
        aiModelPreference: 'flash',
        aiContext: 'No running for two weeks'
      } as any)
      expect(await promptFor({})).toContain('No running for two weeks')
    })

    it('names the kind, number and unit of the goal', async () => {
      const goal = { title: 'Routine', type: 'CONSISTENCY', metric: 'Workouts', targetValue: 5 }
      const prompt = await promptFor({ goal: { ...goal, events: [] } })
      expect(prompt).toContain('Goal Type: CONSISTENCY\n- Weekly commitment: 5 workouts')
    })

    it.each([
      ['no date at all', {}, {}, 'Target date'],
      ['a deadline', {}, { targetDate: new Date('2026-12-01') }, null]
    ])('names no race for a goal without one and with %s', async (_name, goal, plan, absent) => {
      const prompt = await promptFor({
        targetDate: null,
        goal: { title: 'Get fit', type: 'CONSISTENCY', events: [], ...goal },
        ...plan
      })
      expect(prompt).toContain('This goal has no race')
      expect(prompt).not.toContain('Primary Event Date')
      expect(prompt).not.toContain('event demands')
      if (absent) expect(prompt).not.toContain(absent)
      else expect(prompt).toContain('Target date of the goal (no race): ')
    })

    it.each(['EVENT', 'CONSISTENCY'])(
      'takes the end of a plan made by its length for no date of the %s goal (CW-1505)',
      async (type) => {
        const block = await mocks.prisma.trainingBlock.findUnique()
        const prompt = await promptFor({
          startDate: new Date('2026-09-07'),
          targetDate: new Date('2026-10-05'),
          blocks: [{ ...block.plan.blocks[0], durationWeeks: 4 }],
          goal: { title: 'Marathon', type, events: [] }
        })
        expect(prompt).toContain('This goal has no race')
        expect(prompt).not.toContain('Primary Event Date')
        expect(prompt).not.toContain('Target date of the goal')
      }
    )

    it.each(['targetDate', 'eventDate'])(
      'prepares for the race that an event goal only stores as %s (CW-1516)',
      async (field) => {
        const goal = {
          title: 'Marathon',
          type: 'EVENT',
          events: [],
          [field]: new Date('2026-12-01')
        }
        const prompt = await promptFor({ targetDate: new Date('2026-11-23'), goal })
        expect(prompt).toMatch(/Primary Event Date: .*(Dec|12).*1/)
        expect(prompt).not.toContain('has no race')
      }
    )

    it.each([
      [
        '2026-11-08',
        'The plan ends on 2026-10-25, 14 days (2 weeks) before the race on 2026-11-08'
      ],
      ['2026-10-24', null]
    ])('knows whether the last week leads into the race on %s (CW-1562)', async (day, gap) => {
      const race = { title: 'Marathon', date: new Date(`${day}T00:00:00Z`), endDate: null }
      const prompt = await promptFor({ goal: { title: 'Run', type: 'EVENT', events: [race] } })
      if (gap) expect(prompt).toContain(gap)
      else expect(prompt).not.toContain('The plan ends on')
    })

    it('keeps the date of a race that is stored without an event', async () => {
      const goal = { title: 'Marathon', type: 'EVENT', events: [] }
      const prompt = await promptFor({ targetDate: new Date('2026-12-01'), goal })
      expect(prompt).toContain('Primary Event Date: ')
      expect(prompt).not.toContain('has no race')
    })

    it.each([
      [2, '1:1'],
      [3, '2:1'],
      [4, '3:1'],
      [5, '4:1']
    ])('gives only one ratio for rhythm %i', async (recoveryRhythm, ratio) => {
      const prompt = await promptFor({ recoveryRhythm })
      expect(new Set(prompt.match(/\b[1-4]:1(?= \(| rhythm)/g))).toEqual(new Set([ratio]))
    })

    it('says that the fitness is unknown without training on record', async () => {
      vi.mocked(getCurrentFitnessSummary).mockResolvedValueOnce({
        ctl: 0,
        atl: 0,
        tsb: 0,
        formStatus: { description: 'Neutral zone; maintaining fitness' },
        lastUpdated: null,
        day: null
      } as any)
      const prompt = await promptFor({})
      expect(prompt).toContain('CTL, ATL and TSB are unknown')
      expect(prompt).not.toContain('Neutral zone')
      expect(prompt).not.toContain('CTL (Fitness): 0.0')
    })

    it('does not keep a chosen workout that was skipped since', async () => {
      await runGenerateTrainingBlock({
        userId: 'user-1',
        blockId: 'block-1',
        anchorWorkoutIds: ['anchor-1']
      })
      const [query] = mocks.prisma.plannedWorkout.findMany.mock.calls[0]!
      expect(query.where).toMatchObject({ completionStatus: { not: 'SKIPPED' } })
    })
  })

  it('names the recovery weeks of the stored weeks, not of the cadence', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.recoveryWeekIndex = 2
    block.weeks[0].isRecovery = true
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const prompt = mocks.generate.mock.calls[0]![0]
    expect(prompt).toContain('- Recovery Weeks: Week 1\n')
  })

  it('does not count a corrective volume retry', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.weeks[0].volumeTargetMinutes = 10
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.generate.mock.calls.map((call) => call[3].counted)).toEqual([true, false])
  })

  it('saves no block with a session whose load can not fit its week (CW-1516)', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    Object.assign(block.weeks[0], { volumeTargetMinutes: 60, tssTarget: 10 })
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)
    const answer = await mocks.generate()
    const weeks = structuredClone(answer.weeks)
    for (const workout of weeks[0].workouts) workout.tssEstimate = 900
    mocks.generate.mockClear()
    mocks.generate.mockResolvedValue({ ...answer, weeks })

    await expect(
      runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    ).rejects.toThrow('do not fit the weekly targets')
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled()
  })

  it('does not count a new attempt whose unit is already taken', async () => {
    mocks.prisma.llmUsage.findFirst.mockResolvedValueOnce({ id: 'usage-1' })

    await runGenerateTrainingBlock(
      { userId: 'user-1', blockId: 'block-1', requestedAt: '2026-01-01T00:00:00.000Z' },
      { attemptNumber: 2 }
    )

    expect(mocks.generate.mock.calls[0]![3]).toMatchObject({ counted: false })
    expect(mocks.prisma.llmUsage.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          entityId: 'block-1',
          counted: true,
          success: true,
          createdAt: { gte: new Date('2026-01-01T00:00:00.000Z') }
        })
      })
    )
  })

  it('counts a second request for a block that another run has just generated', async () => {
    mocks.prisma.llmUsage.findFirst.mockResolvedValueOnce({ id: 'usage-1' })

    await runGenerateTrainingBlock(
      { userId: 'user-1', blockId: 'block-1', requestedAt: '2026-01-01T00:00:00.000Z' },
      { attemptNumber: 1 }
    )

    expect(mocks.generate.mock.calls[0]![3]).toMatchObject({ counted: true })
  })

  it('uploads every generated week after commit without requesting workout structure', async () => {
    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.upload.mock.calls.map(([row]) => row.title)).toEqual([
      'Monday',
      'Tuesday',
      'Next Monday',
      'Next Wednesday'
    ])
    const externalIds = mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) =>
      data.map((row: Workout) => row.externalId)
    )
    expect(mocks.prisma.plannedWorkout.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          userId: 'user-1',
          externalId: { in: externalIds }
        })
      })
    )
    expect(mocks.structure).not.toHaveBeenCalled()
    const created = mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) =>
      data.map((row: Workout) => row.date)
    )
    expect(refreshStoredFuelingPlans).toHaveBeenCalledWith(
      'user-1',
      expect.arrayContaining(created),
      expect.any(String)
    )
    expect(
      mocks.prisma.trainingBlock.findUnique.mock.calls[0]![0].include.plan.include.goal.include
        .events
    ).toEqual({ where: { userId: 'user-1' } })
  })

  it('regeneration uploads new workouts only, excluding anchors and unrelated rows', async () => {
    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      anchorWorkoutIds: [anchor.id]
    })

    expect(mocks.upload.mock.calls.map(([row]) => row.title)).toEqual([
      'Tuesday',
      'Next Monday',
      'Next Wednesday'
    ])
    expect(mocks.tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: { id: { in: [anchor.id] } },
      data: { trainingWeekId: 'new-week-1' }
    })
    expect(mocks.upload.mock.calls.every(([row]) => row.id.startsWith('created-'))).toBe(true)
    expect(mocks.structure).not.toHaveBeenCalled()
  })

  it('links a kept workout to the week it was moved to during the generation', async () => {
    mocks.prisma.plannedWorkout.findMany.mockImplementation(async ({ where }) =>
      where.id ? [{ ...anchor }] : []
    )
    mocks.generate.mockImplementation(async () => {
      anchor.date = new Date('2026-10-21T00:00:00Z')
      return {
        weeks: [
          { weekNumber: 1, workouts: [workout(1, 'Monday'), workout(2, 'Tuesday')] },
          { weekNumber: 2, workouts: [workout(1, 'Next Monday'), workout(3, 'Next Wednesday')] }
        ]
      }
    })

    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      anchorWorkoutIds: [anchor.id]
    })

    const links = mocks.tx.plannedWorkout.updateMany.mock.calls
      .map(([args]) => args)
      .filter(({ data }) => data.trainingWeekId)
    expect(links).toEqual([
      { where: { id: { in: [anchor.id] } }, data: { trainingWeekId: 'new-week-2' } }
    ])
    // Its new day gets no second session, and its old one is free.
    const created = mocks.tx.plannedWorkout.createMany.mock.calls.flatMap(([{ data }]) => data)
    expect(created.map((row: Workout) => row.title)).toEqual(['Monday', 'Tuesday', 'Next Monday'])
  })

  it('keeps structure generation restricted to the requested week and non-rest workouts', async () => {
    mocks.generate.mockResolvedValue({
      weeks: [
        {
          weekNumber: 1,
          workouts: [workout(1, 'Ride'), workout(2, 'Rest', 'Rest')]
        },
        { weekNumber: 2, workouts: [workout(1, 'Next Monday')] }
      ]
    })
    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      triggerStructureForWeekNumber: 1
    })

    expect(mocks.upload).toHaveBeenCalledTimes(2)
    expect(mocks.structure).toHaveBeenCalledExactlyOnceWith({
      userId: 'user-1',
      plannedWorkoutId: pending.find((row) => row.title === 'Ride')?.id,
      source: 'block'
    })
  })

  it('requests no new structure for a kept workout of the week (CW-1450)', async () => {
    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      anchorWorkoutIds: [anchor.id],
      triggerStructureForWeekNumber: 1
    })

    const { where } = mocks.tx.plannedWorkout.findMany.mock.calls
      .map(([query]) => query)
      .find((query) => query.where.externalId)
    expect(where.externalId.in).toEqual([pending[0]!.externalId])
    expect(mocks.structure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ plannedWorkoutId: pending[0]!.id })
    )
  })

  it('requests the structure of the first week with days left in a plan started in the past', async () => {
    // Week 1 of the block is over on this day, week 2 is not.
    vi.setSystemTime(new Date('2026-10-20T08:00:00Z'))
    mocks.generate.mockResolvedValue({
      weeks: [
        { weekNumber: 1, workouts: [] },
        { weekNumber: 2, workouts: [workout(4, 'Thursday')] }
      ]
    })

    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      triggerStructureForWeekNumber: 1
    })

    expect(mocks.structure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ plannedWorkoutId: pending[0]?.id })
    )
  })

  it('requests the structure of the next week when the first one is off (CW-1381)', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    Object.assign(block.weeks[0], { volumeTargetMinutes: 0, tssTarget: 0 })
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue(block)
    mocks.tx.trainingWeek.findMany.mockResolvedValue(
      block.weeks.map((week: any) => ({ id: `old-week-${week.weekNumber}`, ...week }))
    )
    mocks.generate.mockResolvedValue({
      weeks: [{ weekNumber: 2, workouts: [workout(4, 'Thursday')] }]
    })

    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      triggerStructureForWeekNumber: 1
    })

    expect(mocks.structure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ plannedWorkoutId: pending[0]?.id })
    )
  })

  it('never contacts the provider or queues structure when the transaction rolls back', async () => {
    failCommit = true
    await expect(
      runGenerateTrainingBlock({
        userId: 'user-1',
        blockId: 'block-1',
        triggerStructureForWeekNumber: 1
      })
    ).rejects.toThrow('Transaction rolled back')

    expect(mocks.tx.plannedWorkout.createMany).toHaveBeenCalledTimes(2)
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.structure).not.toHaveBeenCalled()
  })

  it('persists zero-duration Rest days without uploading them as provider activities', async () => {
    mocks.prisma.user.findUnique.mockResolvedValue({
      language: 'English',
      defaultWorkoutStartTime: '09:15'
    })
    const read = mocks.tx.plannedWorkout.findMany.getMockImplementation()!
    mocks.tx.plannedWorkout.findMany.mockImplementation(async (query) =>
      query.where.userId && query.where.date ? [] : read(query)
    )
    mocks.generate.mockResolvedValue({
      weeks: [
        {
          weekNumber: 1,
          workouts: [workout(1, 'Monday ride'), workout(2, 'Rest', 'Rest')]
        },
        { weekNumber: 2, workouts: [workout(1, 'Next Monday')] }
      ]
    })
    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          title: 'Rest',
          type: 'Rest',
          durationSec: 0,
          startTime: null
        }),
        expect.objectContaining({ title: 'Monday ride', startTime: '09:15' })
      ])
    )
    expect(mocks.upload.mock.calls.map(([row]) => row.title)).toEqual([
      'Monday ride',
      'Next Monday'
    ])
    expect(mocks.structure).not.toHaveBeenCalled()
  })

  it('continues publishing and queuing structure after a recoverable provider failure', async () => {
    mocks.upload.mockResolvedValueOnce({
      attempted: true,
      synced: false,
      error: 'Provider unavailable; upload queued for retry'
    })
    const result = await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      triggerStructureForWeekNumber: 1
    })

    expect(result.success).toBe(true)
    expect(mocks.upload).toHaveBeenCalledTimes(4)
    expect(mocks.structure).toHaveBeenCalledTimes(2)
  })

  it('does not fail committed generation if one upload helper unexpectedly throws', async () => {
    mocks.upload.mockRejectedValueOnce(new Error('Upload state unavailable'))
    const result = await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      triggerStructureForWeekNumber: 1
    })

    expect(result.success).toBe(true)
    expect(mocks.upload).toHaveBeenCalledTimes(4)
    expect(mocks.structure).toHaveBeenCalledTimes(2)
    expect(mocks.tx.plannedWorkout.createMany).toHaveBeenCalledTimes(2)
  })

  it('keeps committed generation and structure requests when the upload read fails', async () => {
    mocks.prisma.plannedWorkout.findMany.mockImplementation(async ({ where }) => {
      if (where.managedBy === 'USER') return []
      throw new Error('Read unavailable')
    })
    const result = await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      triggerStructureForWeekNumber: 1
    })

    expect(result.success).toBe(true)
    expect(committed.filter((row) => row.id.startsWith('created-'))).toHaveLength(4)
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.structure).toHaveBeenCalledTimes(2)
    expect(logger.warn).toHaveBeenCalledWith(
      '[GenerateBlock] Failed to read committed workouts for Intervals auto-upload',
      { blockId: 'block-1', error: 'Read unavailable' }
    )
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('does not upload anything if the block was deleted during generation', async () => {
    mocks.tx.trainingBlock.findUnique.mockResolvedValue(null)
    await expect(
      runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
    ).resolves.toMatchObject({ skipped: true })

    expect(mocks.tx.plannedWorkout.createMany).not.toHaveBeenCalled()
    expect(mocks.upload).not.toHaveBeenCalled()
    // Only the athlete's own sessions were read, before the generation.
    expect(mocks.prisma.plannedWorkout.findMany).toHaveBeenCalledTimes(1)
  })

  it.each(['ABANDONED', 'ARCHIVED'])(
    'saves nothing if the plan became %s during generation',
    async (status) => {
      mocks.tx.$queryRaw.mockResolvedValue([{ status }])
      await expect(
        runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })
      ).resolves.toMatchObject({ skipped: true })

      expect(mocks.tx.plannedWorkout.deleteMany).not.toHaveBeenCalled()
      expect(mocks.tx.plannedWorkout.createMany).not.toHaveBeenCalled()
      expect(mocks.upload).not.toHaveBeenCalled()
    }
  )

  it('asks the AI nothing for a plan that has already ended', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    mocks.prisma.trainingBlock.findUnique.mockResolvedValue({
      ...block,
      plan: { ...block.plan, status: 'ABANDONED' }
    })
    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    expect(mocks.generate).not.toHaveBeenCalled()
    expect(mocks.tx.plannedWorkout.createMany).not.toHaveBeenCalled()
  })

  const regenerate = () =>
    runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      anchorWorkoutIds: [anchor.id],
      triggerStructureForWeekNumber: 1
    })

  it('writes exact remote identities before local deletion and processes only committed outbox items', async () => {
    await regenerate()

    expect(mocks.tx.syncQueue.create.mock.calls.map(([{ data }]) => data)).toEqual([
      {
        userId: 'user-1',
        entityType: 'planned_workout',
        entityId: 'legacy',
        operation: 'DELETE',
        structureRevision: null,
        payload: { externalId: '123' },
        status: 'PENDING',
        attempts: 0
      },
      {
        userId: 'user-1',
        entityType: 'planned_workout',
        entityId: 'published',
        operation: 'DELETE',
        structureRevision: null,
        payload: { externalId: '456' },
        status: 'PENDING',
        attempts: 0
      }
    ])
    expect(mocks.tx.syncQueue.create.mock.invocationCallOrder[1]).toBeLessThan(
      mocks.tx.plannedWorkout.deleteMany.mock.invocationCallOrder[0]!
    )
    expect(mocks.processDelete).toHaveBeenCalledTimes(2)
    expect(mocks.prisma.syncQueue.updateMany).not.toHaveBeenCalled()
    expect(committedQueue.every((item) => item.status === 'COMPLETED')).toBe(true)
    expect(mocks.structure).toHaveBeenCalledTimes(1)
  })

  it('does not call the provider or persist outbox rows after rollback', async () => {
    failCommit = true
    await expect(regenerate()).rejects.toThrow('Transaction rolled back')

    expect(mocks.tx.syncQueue.create).toHaveBeenCalledTimes(2)
    expect(committedQueue).toEqual([])
    expect(mocks.processDelete).not.toHaveBeenCalled()
    expect(mocks.prisma.syncQueue.updateMany).not.toHaveBeenCalled()
  })

  it('falls back to legacy IDs for invalid targets and prefers a conflicting target only when Coach Watts created its event', async () => {
    replacedRows = [
      oldWorkout('null-target', '101', {
        publishTargets: [{ provider: 'intervals', externalId: null }]
      }),
      oldWorkout('invalid-target', '102', {
        publishTargets: [{ provider: 'intervals', externalId: 'ai-gen-unpublished' }]
      }),
      oldWorkout('conflicting-target', '103', {
        publishTargets: [{ provider: 'intervals', externalId: '104', createdByCoachWatts: true }]
      }),
      oldWorkout('older-target', '107', {
        publishTargets: [{ provider: 'intervals', externalId: '106' }]
      }),
      oldWorkout('other-provider-null-target', '105', {
        managedBy: 'GARMIN',
        publishTargets: [{ provider: 'intervals', externalId: null }]
      })
    ]
    await regenerate()

    expect(
      mocks.tx.syncQueue.create.mock.calls.map(([{ data }]) => [
        data.entityId,
        data.payload.externalId
      ])
    ).toEqual([
      ['null-target', '101'],
      ['invalid-target', '102'],
      ['conflicting-target', '104'],
      ['older-target', '107']
    ])
    expect(mocks.processDelete).toHaveBeenCalledTimes(4)
  })

  it('keeps provider failures retryable without failing committed generation or structure', async () => {
    mocks.processDelete.mockImplementation(async (item) => {
      item.status = 'PENDING'
      return false
    })
    const result = await regenerate()

    expect(result.success).toBe(true)
    expect(mocks.processDelete).toHaveBeenCalledTimes(2)
    expect(committedQueue.every((item) => item.status === 'PENDING')).toBe(true)
    expect(mocks.structure).toHaveBeenCalledTimes(1)
  })

  it('leaves deletion pending when processing throws and continues other deletions', async () => {
    mocks.processDelete.mockRejectedValueOnce(new Error('Retry processor unavailable'))
    const result = await regenerate()

    expect(result.success).toBe(true)
    expect(mocks.processDelete).toHaveBeenCalledTimes(2)
    expect(committedQueue.map((item) => item.status)).toEqual(['PENDING', 'COMPLETED'])
    expect(mocks.prisma.syncQueue.updateMany).not.toHaveBeenCalled()
    expect(mocks.structure).toHaveBeenCalledTimes(1)
  })

  it('cannot delete local rows if saving the deletion outbox fails', async () => {
    mocks.tx.syncQueue.create.mockRejectedValueOnce(new Error('Outbox unavailable'))
    await expect(regenerate()).rejects.toThrow('Outbox unavailable')

    expect(mocks.tx.plannedWorkout.deleteMany).not.toHaveBeenCalled()
    expect(committedQueue).toEqual([])
    expect(mocks.processDelete).not.toHaveBeenCalled()
  })

  it('attempts committed replacement deletions before uploading the regenerated workouts', async () => {
    await regenerate()

    expect(mocks.processDelete).toHaveBeenCalledTimes(2)
    expect(mocks.upload).toHaveBeenCalledTimes(3)
    expect(mocks.processDelete.mock.invocationCallOrder.at(-1)).toBeLessThan(
      mocks.upload.mock.invocationCallOrder[0]!
    )
    expect(committedQueue.every((item) => item.status === 'COMPLETED')).toBe(true)
    expect(mocks.upload.mock.calls.map(([row]) => row.title)).toEqual([
      'Tuesday',
      'Next Monday',
      'Next Wednesday'
    ])
  })

  it('keeps completed, linked and past workouts and moves them to the new week', async () => {
    vi.setSystemTime(new Date('2026-10-14T08:00:00Z'))
    const today = new Date('2026-10-14T00:00:00Z')
    replacedRows = [
      oldWorkout('past', '101', { date: new Date('2026-10-12T00:00:00Z') }),
      oldWorkout('completed', '102', { date: today, completed: true }),
      oldWorkout('linked', '103', {
        date: new Date('2026-10-20T00:00:00Z'),
        completedWorkouts: [{ id: 'activity-1' }]
      }),
      oldWorkout('marked-done', '104', {
        date: new Date('2026-10-21T00:00:00Z'),
        completionStatus: 'COMPLETED'
      }),
      oldWorkout('future', '105', { date: new Date('2026-10-15T00:00:00Z'), completed: null })
    ]
    mocks.generate.mockResolvedValue({
      weeks: [
        { weekNumber: 1, workouts: [workout(3, 'Again'), workout(4, 'Thursday')] },
        { weekNumber: 2, workouts: [workout(4, 'Next Thursday')] }
      ]
    })

    await runGenerateTrainingBlock({
      userId: 'user-1',
      blockId: 'block-1',
      triggerStructureForWeekNumber: 1
    })

    expect(committedQueue.map((item) => item.entityId)).toEqual(['future'])
    expect(mocks.tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['past', 'completed'] } },
      data: { trainingWeekId: 'new-week-1' }
    })
    expect(mocks.tx.plannedWorkout.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['linked', 'marked-done'] } },
      data: { trainingWeekId: 'new-week-2' }
    })
    // Today's ride is done, so it is not prescribed a second time.
    expect(pending.map((row) => row.title)).toEqual(['Thursday', 'Next Thursday'])
    expect(mocks.structure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ plannedWorkoutId: pending[0]!.id })
    )
  })

  it('counts a completed session that stays against the weekly volume', async () => {
    const block = await mocks.prisma.trainingBlock.findUnique()
    block.weeks[0].volumeTargetMinutes = 120
    mocks.tx.trainingWeek.findMany.mockResolvedValue([
      { id: 'old-week-1', weekNumber: 1, volumeTargetMinutes: 120 }
    ])
    replacedRows = [
      oldWorkout('done', '101', {
        date: new Date('2026-10-14'),
        completed: true,
        durationSec: 90 * 60
      })
    ]
    mocks.generate.mockResolvedValue({
      weeks: [
        {
          weekNumber: 1,
          workouts: [workout(1, 'Monday'), workout(3, 'Again'), workout(4, 'Thursday')]
        },
        { weekNumber: 2, workouts: [workout(1, 'Next Monday')] }
      ]
    })

    await runGenerateTrainingBlock({ userId: 'user-1', blockId: 'block-1' })

    const week = createdWorkouts().filter((w) => w.date < new Date('2026-10-19'))
    const minutes = week.reduce((sum, w) => sum + (w.durationSec ?? 0) / 60, 0)
    expect(minutes).toBeGreaterThan(0)
    expect(90 + minutes).toBeLessThanOrEqual(120 * 1.2)
  })
})
