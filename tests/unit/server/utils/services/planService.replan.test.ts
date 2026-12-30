import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  endGeneratedWeeks,
  markMovedPlannedWorkouts,
  processQueuedRemovals,
  queueMovedPlannedWorkouts,
  removeGeneratedPlannedWorkouts
} from '../../../../../server/utils/planned-workout-service'
import { trainingWeekRepository } from '../../../../../server/utils/repositories/trainingWeekRepository'
import { planService } from '../../../../../server/utils/services/planService'

// In-memory stand-in for the rows a replan reads and rewrites.
const db = vi.hoisted(() => ({
  plan: null as any,
  blocks: [] as any[],
  weeks: [] as any[],
  workouts: [] as any[],
  nextId: 0
}))

const tx = vi.hoisted(() => {
  const addDays = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000)

  return {
    $queryRaw: vi.fn(async () => []),
    event: { findMany: vi.fn(async () => []) },
    plannedWorkout: {
      findMany: vi.fn(async ({ where }: any) =>
        db.workouts.filter(
          (w) =>
            where.trainingWeekId.in.includes(w.trainingWeekId) &&
            w.date >= where.date.gte &&
            !w.completed
        )
      )
    },
    // Applies the reflow UPDATEs to the in-memory rows, whichever column selects them.
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: any[]) => {
      const sql = strings.join('?')
      const days = values[0]
      const param = values.at(-1)
      if (sql.includes('UPDATE "PlannedWorkout"')) {
        for (const workout of db.workouts) {
          if (param.includes(workout.id)) workout.date = addDays(workout.date, days)
        }
        return
      }
      for (const week of db.weeks) {
        const matches = sql.includes('"blockId" = ?')
          ? week.blockId === param
          : param.includes(week.id)
        if (!matches) continue
        week.startDate = addDays(week.startDate, days)
        week.endDate = addDays(week.endDate, days)
      }
    })
  }
})

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { $transaction: (fn: any) => fn(tx) }
}))

vi.mock('../../../../../server/utils/plans/moved-sessions', () => ({
  findOtherDays: vi.fn(async () => new Map())
}))
vi.mock('../../../../../server/utils/date', async (original) => ({
  ...(await original<typeof import('../../../../../server/utils/date')>()),
  getUserTimezone: vi.fn(async () => 'UTC')
}))

vi.mock('../../../../../server/utils/repositories/trainingPlanRepository', () => ({
  trainingPlanRepository: {
    getById: vi.fn(async () => db.plan),
    update: vi.fn(async (_id: string, _userId: string, data: any) => Object.assign(db.plan, data))
  }
}))

vi.mock('../../../../../server/utils/repositories/trainingBlockRepository', () => ({
  trainingBlockRepository: {
    create: vi.fn(async (data: any) => {
      const block = { id: `block-${++db.nextId}`, ...data }
      db.blocks.push(block)
      return block
    }),
    update: vi.fn(async (id: string, data: any) => {
      Object.assign(
        db.blocks.find((b) => b.id === id),
        data
      )
    }),
    delete: vi.fn(async (id: string) => {
      db.blocks = db.blocks.filter((b) => b.id !== id)
      db.weeks = db.weeks.filter((w) => w.blockId !== id)
    })
  }
}))

vi.mock('../../../../../server/utils/repositories/trainingWeekRepository', () => ({
  trainingWeekRepository: {
    create: vi.fn(async (data: any) => {
      db.weeks.push({ id: `week-${++db.nextId}`, ...data })
    }),
    update: vi.fn(async (id: string, data: any) => {
      Object.assign(
        db.weeks.find((w) => w.id === id),
        data
      )
    }),
    deleteMany: vi.fn(async (where: any) => {
      db.weeks = db.weeks.filter((w) => !where.id.in.includes(w.id))
    })
  }
}))

vi.mock('../../../../../server/utils/plans/replaced-plans', () => ({
  clearDaysTakenOver: vi.fn(async () => 0)
}))
vi.mock('../../../../../server/utils/plans/recent-volume', () => ({
  getRampBaseMinutes: vi.fn(async () => 240)
}))

vi.mock('../../../../../server/utils/planned-workout-service', () => ({
  endGeneratedWeeks: vi.fn(),
  markMovedPlannedWorkouts: vi.fn(async () => ['workout-1']),
  queueMovedPlannedWorkouts: vi.fn(),
  processQueuedRemovals: vi.fn(),
  removeGeneratedPlannedWorkouts: vi.fn(async (_tx: any, _userId: string, weekIds: string[]) => {
    const kept = db.workouts.filter((w) => !weekIds.includes(w.trainingWeekId))
    const removed = db.workouts.length - kept.length
    db.workouts = kept
    return removed
  })
}))

const PLAN_START = new Date('2026-01-05T00:00:00.000Z')
const day = (offset: number) => new Date(PLAN_START.getTime() + offset * 86_400_000)
const iso = (date: Date) => date.toISOString().slice(0, 10)

/** Seeds contiguous blocks, one workout on the second day of every week. */
function seedPlan(durations: Record<string, number>) {
  let offset = 0
  Object.entries(durations).forEach(([id, durationWeeks], index) => {
    db.blocks.push({
      id,
      order: index + 1,
      durationWeeks,
      startDate: day(offset),
      updatedAt: PLAN_START
    })
    for (let n = 1; n <= durationWeeks; n++) {
      const weekId = `${id}-w${n}`
      db.weeks.push({
        id: weekId,
        blockId: id,
        weekNumber: n,
        startDate: day(offset),
        endDate: day(offset + 6),
        volumeTargetMinutes: 300,
        isRecovery: false
      })
      db.workouts.push({
        id: `${weekId}-workout`,
        trainingWeekId: weekId,
        date: day(offset + 1),
        managedBy: 'COACH_WATTS'
      })
      offset += 7
    }
  })
  db.plan = {
    id: 'plan-1',
    startDate: PLAN_START,
    recoveryRhythm: 4,
    blocks: db.blocks.map((block) => ({
      ...block,
      weeks: db.weeks.filter((w) => w.blockId === block.id).map((w) => ({ ...w }))
    }))
  }
}

function replan(...blocks: Array<[id: string, durationWeeks: number]>) {
  return planService.replanStructure(
    'user-1',
    'plan-1',
    blocks.map(([id, durationWeeks], index) => ({
      id,
      name: id,
      type: 'BASE',
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks,
      order: index + 1
    }))
  )
}

const weekStarts = (blockId: string) =>
  db.weeks
    .filter((w) => w.blockId === blockId)
    .sort((a, b) => a.weekNumber - b.weekNumber)
    .map((w) => iso(w.startDate))

const workoutDates = (blockId: string) =>
  db.workouts.filter((w) => w.trainingWeekId.startsWith(`${blockId}-`)).map((w) => iso(w.date))

/** Every week starts seven days after the previous one, from the plan start. */
function expectContiguousPlan(totalWeeks: number) {
  const starts = db.weeks.map((w) => iso(w.startDate)).sort()
  expect(starts).toEqual(Array.from({ length: totalWeeks }, (_, i) => iso(day(i * 7))))
  for (const week of db.weeks) {
    expect(week.endDate.getTime() - week.startDate.getTime()).toBe(6 * 86_400_000)
  }
  expect(iso(db.plan.targetDate)).toBe(iso(day(totalWeeks * 7)))
}

describe('planService.replanStructure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ now: PLAN_START, toFake: ['Date'] })
    db.plan = null
    db.blocks = []
    db.weeks = []
    db.workouts = []
    db.nextId = 0
  })

  it('refuses a block of more than 12 weeks, but keeps a longer one (CW-1516)', async () => {
    seedPlan({ base: 14, build: 4 })
    await expect(replan(['base', 14], ['build', 13])).rejects.toMatchObject({ statusCode: 400 })
    await expect(replan(['base', 15], ['build', 4])).rejects.toMatchObject({ statusCode: 400 })
    await expect(replan(['base', 14], ['build', 5])).resolves.toEqual({ success: true })
  })

  it('gives a block that becomes a taper reduced targets, and keeps typed ones (CW-1516)', async () => {
    seedPlan({ base: 2, build: 3 })
    for (const block of db.plan.blocks) {
      block.type = 'BASE'
      for (const week of block.weeks) week.tssTarget = 250
    }
    Object.assign(db.plan.blocks[1].weeks[1], { volumeTargetMinutes: 270, tssTarget: 200 })
    const block = (id: string, type: string, durationWeeks: number, order: number) => ({
      id,
      name: id,
      type,
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks,
      order
    })

    await planService.replanStructure('user-1', 'plan-1', [
      block('base', 'BASE', 2, 1),
      block('build', 'PEAK', 3, 2)
    ])

    expect(
      vi.mocked(trainingWeekRepository.update).mock.calls.map(([id, data]) => [id, data])
    ).toEqual([
      ['build-w1', { volumeTargetMinutes: 250, tssTarget: 208 }],
      ['build-w3', { volumeTargetMinutes: 150, tssTarget: 125 }]
    ])
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('places extension weeks once when an extended block also moves later', async () => {
    seedPlan({ a: 2, b: 2 })

    await replan(['a', 3], ['b', 3])

    expect(weekStarts('b')).toEqual(['2026-01-26', '2026-02-02', '2026-02-09'])
    expect(workoutDates('b')).toEqual(['2026-01-27', '2026-02-03'])
    expect(workoutDates('a')).toEqual(['2026-01-06', '2026-01-13'])
    expectContiguousPlan(6)
    expect(markMovedPlannedWorkouts).toHaveBeenCalledExactlyOnceWith(tx, 'user-1', {
      id: { in: ['b-w1-workout', 'b-w2-workout'] }
    })
    expect(queueMovedPlannedWorkouts).toHaveBeenCalledExactlyOnceWith('user-1', ['workout-1'])
  })

  it('places extension weeks once when an extended block moves earlier', async () => {
    seedPlan({ a: 3, b: 2 })

    await replan(['a', 2], ['b', 3])

    expect(weekStarts('b')).toEqual(['2026-01-19', '2026-01-26', '2026-02-02'])
    expect(workoutDates('b')).toEqual(['2026-01-20', '2026-01-27'])
    expectContiguousPlan(5)
  })

  it('moves the remaining weeks of a block that shrinks and moves', async () => {
    seedPlan({ a: 2, b: 3 })

    await replan(['a', 3], ['b', 2])

    expect(weekStarts('b')).toEqual(['2026-01-26', '2026-02-02'])
    expect(workoutDates('b')).toEqual(['2026-01-27', '2026-02-03'])
    expectContiguousPlan(5)
  })

  it('moves the blocks after a new block exactly once', async () => {
    seedPlan({ a: 2, b: 2 })

    await replan(['a', 2], ['new-1', 2], ['b', 3])

    expect(weekStarts('b')).toEqual(['2026-02-02', '2026-02-09', '2026-02-16'])
    expect(workoutDates('b')).toEqual(['2026-02-03', '2026-02-10'])
    expectContiguousPlan(7)
  })

  it.each([
    [
      'a shorter block',
      [
        ['a', 2],
        ['b', 1]
      ],
      '2026-01-26'
    ],
    [
      'a longer block',
      [
        ['a', 3],
        ['b', 2]
      ],
      '2026-01-19'
    ],
    ['a deleted block', [['a', 2]], '2026-01-19'],
    [
      'another order',
      [
        ['b', 2],
        ['a', 2]
      ],
      '2026-01-05'
    ]
  ] as Array<[string, Array<[string, number]>, string]>)(
    'ends the generated weeks from the first day that changes: %s',
    async (_name, blocks, firstDay) => {
      seedPlan({ a: 2, b: 2 })
      await replan(...blocks)
      expect(endGeneratedWeeks).toHaveBeenCalledExactlyOnceWith(
        tx,
        'user-1',
        'plan-1',
        new Date(firstDay)
      )
    }
  )

  it('moves nothing when a block starts at another time of its day (CW-1627)', async () => {
    seedPlan({ base: 2, build: 2 })
    // The plan editor stores days, while the plan has the time of day it was made at.
    db.plan.startDate = new Date(PLAN_START.getTime() + 15 * 60 * 60 * 1000)
    const before = [weekStarts('base'), weekStarts('build')]

    await replan(['base', 2], ['build', 2])

    expect([weekStarts('base'), weekStarts('build')]).toEqual(before)
  })

  it('starts a new block behind a week that comes after a break (CW-1633)', async () => {
    seedPlan({ a: 3 })
    for (const week of [db.weeks[2], db.plan.blocks[0].weeks[2]]) {
      Object.assign(week, { startDate: day(35), endDate: day(41) })
    }
    db.plan.targetDate = day(42)

    await replan(['a', 3])
    expect(weekStarts('a')).toEqual([0, 7, 35].map((offset) => iso(day(offset))))
    expect(db.plan.targetDate).toEqual(day(42))

    await replan(['a', 3], ['new-1', 1])
    expect(weekStarts('a')).toEqual([0, 7, 35].map((offset) => iso(day(offset))))
    expect(weekStarts('block-1')).toEqual([iso(day(42))])
    expect(db.plan.targetDate).toEqual(day(49))
  })

  it('removes only the sessions that a question named (CW-1633)', async () => {
    seedPlan({ a: 2, b: 2 })
    await planService.replanStructure(
      'user-1',
      'plan-1',
      [
        {
          id: 'a',
          name: 'a',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          durationWeeks: 1,
          order: 1
        }
      ],
      undefined,
      ['asked']
    )
    for (const weekIds of [['b-w1', 'b-w2'], ['a-w2']]) {
      expect(removeGeneratedPlannedWorkouts).toHaveBeenCalledWith(
        tx,
        'user-1',
        weekIds,
        expect.any(Date),
        { id: { in: ['asked'] } }
      )
    }
  })

  it('keeps the generated weeks when no week changes', async () => {
    seedPlan({ a: 2, b: 2 })
    await replan(['a', 2], ['b', 2])
    expect(endGeneratedWeeks).not.toHaveBeenCalled()
  })

  it('removes the generated workouts of deleted blocks and dropped weeks, and starts their removals', async () => {
    seedPlan({ a: 2, b: 2 })

    await replan(['b', 1])

    expect(removeGeneratedPlannedWorkouts).toHaveBeenCalledWith(
      tx,
      'user-1',
      ['a-w1', 'a-w2'],
      expect.any(Date)
    )
    expect(removeGeneratedPlannedWorkouts).toHaveBeenCalledWith(
      tx,
      'user-1',
      ['b-w2'],
      expect.any(Date)
    )
    expect(processQueuedRemovals).toHaveBeenCalledExactlyOnceWith(3)
  })

  it('keeps the dates of completed and past workouts in a moved week', async () => {
    seedPlan({ a: 1, b: 3 })
    // b starts on 2026-01-12, with workouts on the 13th, 20th and 27th.
    vi.setSystemTime(new Date('2026-01-14T12:00:00.000Z'))
    db.workouts.find((w) => w.id === 'b-w2-workout').completed = true

    await replan(['a', 2], ['b', 3])

    expect(weekStarts('b')).toEqual(['2026-01-19', '2026-01-26', '2026-02-02'])
    expect(workoutDates('b')).toEqual(['2026-01-13', '2026-01-20', '2026-02-03'])
    expect(markMovedPlannedWorkouts).toHaveBeenCalledExactlyOnceWith(tx, 'user-1', {
      id: { in: ['b-w3-workout'] }
    })
  })

  it('refuses a change that would move upcoming workouts into the past', async () => {
    seedPlan({ a: 2, b: 1 })
    vi.setSystemTime(new Date('2026-01-19T12:00:00.000Z'))

    await expect(replan(['b', 1])).rejects.toMatchObject({ statusCode: 409 })
    expect(queueMovedPlannedWorkouts).not.toHaveBeenCalled()
  })

  it('starts a new first block on the ramp of recent training', async () => {
    seedPlan({ a: 2 })

    await replan(['new-1', 2], ['a', 2])

    const newWeeks = db.weeks.filter((w) => w.blockId.startsWith('block-'))
    expect(newWeeks.map((w) => w.volumeTargetMinutes)).toEqual([240, 264])
  })

  it('does not count a week set to 0 hours on the ramp', async () => {
    seedPlan({ a: 2 })
    for (const week of [db.weeks[0], db.plan.blocks[0].weeks[0]]) {
      Object.assign(week, { volumeTargetMinutes: 0, tssTarget: 0 })
    }

    await replan(['a', 3])

    expect(db.weeks.at(-1).volumeTargetMinutes).toBe(264)
  })

  it('keeps the recovery override of a block that the request leaves out', async () => {
    seedPlan({ a: 1 })
    db.blocks[0].recoveryWeekIndex = 2
    db.plan.blocks[0].recoveryWeekIndex = 2

    await replan(['a', 2])

    expect(db.weeks.at(-1).isRecovery).toBe(true)
  })

  it('does not add a recovery week next to a stored one', async () => {
    seedPlan({ a: 3, b: 4 })
    const recovery = () => db.weeks.filter((w) => w.isRecovery).map((w) => w.id)
    const store = (ids: string[]) => {
      for (const w of [...db.weeks, ...db.plan.blocks.flatMap((b: any) => b.weeks)]) {
        w.isRecovery = ids.includes(w.id)
      }
    }

    store(['b-w1'])
    await replan(['a', 4], ['b', 4])
    expect(recovery()).toEqual(['b-w1'])

    db.blocks = []
    db.weeks = []
    seedPlan({ a: 3, b: 4 })
    store(['b-w4'])
    await replan(['a', 3], ['b', 5])
    expect(recovery()).toEqual(['b-w4'])
  })

  it('keeps the day of the event as the end of the plan', async () => {
    seedPlan({ a: 2 })
    const eventDay = day(10)
    db.plan.targetDate = eventDay
    db.plan.goal = { targetDate: null, eventDate: eventDay, events: [] }

    await replan(['a', 2])
    expect(db.plan.targetDate).toBe(eventDay)

    // An end that is not a goal day follows the length of the blocks.
    db.plan.targetDate = day(13)
    await replan(['a', 2])
    expect(db.plan.targetDate).toEqual(day(13))
    await replan(['a', 3])
    expect(db.plan.targetDate).toEqual(day(21))
  })

  it('leaves existing dates alone when the block start is unchanged', async () => {
    seedPlan({ a: 2 })

    await replan(['a', 3])

    expect(tx.$executeRaw).not.toHaveBeenCalled()
    expect(markMovedPlannedWorkouts).not.toHaveBeenCalled()
    expect(workoutDates('a')).toEqual(['2026-01-06', '2026-01-13'])
    expectContiguousPlan(3)
  })

  describe('an edit of an older timeline', () => {
    const config = (id: string) => ({
      id,
      name: 'Renamed',
      type: 'BASE',
      primaryFocus: 'AEROBIC_ENDURANCE',
      durationWeeks: 2,
      order: 1
    })
    const base = (id: string, updatedAt = PLAN_START) => ({
      id,
      updatedAt: updatedAt.toISOString()
    })

    it.each([
      ['a block was added', { a: 2, b: 2 }, ['a'], [base('a')]],
      ['a block was changed', { a: 2 }, ['a'], [base('a', day(-1))]],
      ['a block was deleted', { a: 2 }, ['a', 'gone'], undefined]
    ])('is refused when %s', async (_name, durations, ids, baseBlocks) => {
      seedPlan(durations as Record<string, number>)

      await expect(
        planService.replanStructure('user-1', 'plan-1', ids.map(config), baseBlocks)
      ).rejects.toMatchObject({ statusCode: 409 })

      expect(db.blocks).toHaveLength(Object.keys(durations).length)
      expect(removeGeneratedPlannedWorkouts).not.toHaveBeenCalled()
    })

    it.each(['ARCHIVED', 'ABANDONED'])('is refused when the plan is %s by now', async (status) => {
      seedPlan({ a: 2, b: 2 })
      db.plan.status = status

      await expect(
        planService.replanStructure('user-1', 'plan-1', [config('a'), config('b')])
      ).rejects.toMatchObject({ statusCode: 409 })
      expect(db.blocks.map((b) => b.name)).not.toContain('Renamed')
    })

    it('does not stop an edit of the current one', async () => {
      seedPlan({ a: 2, b: 2 })
      await planService.replanStructure('user-1', 'plan-1', [config('a')], [base('a'), base('b')])
      expect(db.blocks.map((b) => [b.id, b.name])).toEqual([['a', 'Renamed']])
    })
  })
})
