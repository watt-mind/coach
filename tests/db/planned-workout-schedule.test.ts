import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { writeCanonicalPlannedWorkoutStructure } from '../../server/utils/canonical-planned-workout-write'
import { prisma } from '../../server/utils/db'
import { requeuePendingPublication } from '../../server/utils/planned-workout-manual-structure-edit'
import {
  movePlannedWorkoutForUser,
  updatePlannedWorkoutForUser
} from '../../server/utils/planned-workout-service'
import { getServerSession } from '../../server/utils/session'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/session', () => ({ getServerSession: vi.fn() }))

const userId = 'planned-schedule-user'
const id = 'planned-schedule-workout'
const day = (key: string) => new Date(`${key}T00:00:00Z`)
const clear = async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
}
const read = () => prisma.plannedWorkout.findUniqueOrThrow({ where: { id } })
const plan = (values: object) =>
  prisma.plannedWorkout.create({
    data: {
      userId,
      externalId: crypto.randomUUID(),
      date: day('2027-03-01'),
      title: 'Ride',
      type: 'Ride',
      durationSec: 3600,
      ...values
    }
  })

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'planned-schedule@example.test' } })
  await plan({ id, startTime: '08:00' })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

describe('a change from a view of the old schedule (CW-1410)', () => {
  it('is refused when another move commits between the check and the update', async () => {
    let update!: Promise<unknown>
    await prisma.$transaction(async (tx) => {
      await tx.plannedWorkout.update({ where: { id }, data: { date: day('2027-03-03') } })
      update = updatePlannedWorkoutForUser(userId, id, {
        date: '2027-03-01',
        startTime: '09:00',
        sourceDate: '2027-03-01',
        sourceStartTime: '08:00'
      })
      update.catch(() => {})
      // Until the update waits for this row
      await vi.waitFor(
        async () => {
          const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
            SELECT count(*) AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`
          expect(Number(row!.waiting)).toBe(1)
        },
        { timeout: 4000, interval: 20 }
      )
    })

    await expect(update).rejects.toMatchObject({ statusCode: 409 })
    expect(await read()).toMatchObject({ date: day('2027-03-03'), startTime: '08:00' })
  })

  it('saves new steps together with the move, or neither', async () => {
    const structuredWorkout = { steps: [{ type: 'Active', durationSeconds: 1800, power: 0.7 }] }
    const seen = { sourceDate: '2027-03-01', sourceStartTime: '08:00' }
    const results = await Promise.allSettled(
      ['2027-03-04', '2027-03-05'].map((date) =>
        updatePlannedWorkoutForUser(userId, id, { date, structuredWorkout, ...seen })
      )
    )
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(await read()).toMatchObject({ structureRevision: 1, durationSec: 1800 })
  })

  it('waits for a generation that starts meanwhile, instead of a deadlock (CW-1423)', async () => {
    const run = await prisma.workoutStructureGenerationRun.create({
      data: {
        plannedWorkoutId: id,
        userId,
        mode: 'generate',
        generationRevision: 0,
        idempotencyKey: crypto.randomUUID(),
        status: 'RUNNING',
        source: 'api'
      }
    })
    let update!: Promise<unknown>
    // As in beginStructureGenerationRun: the runs first, then the workout
    await prisma.$transaction(async (tx) => {
      await tx.workoutStructureGenerationRun.update({
        where: { id: run.id },
        data: { status: 'SUPERSEDED' }
      })
      update = updatePlannedWorkoutForUser(userId, id, {
        date: '2027-03-04',
        durationSec: 1800,
        sourceDate: '2027-03-01'
      })
      update.catch(() => {})
      await vi.waitFor(
        async () => {
          const [row] = await prisma.$queryRaw<{ waiting: bigint }[]>`
            SELECT count(*) AS waiting FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`
          expect(Number(row!.waiting)).toBe(1)
        },
        { timeout: 4000, interval: 20 }
      )
      await tx.plannedWorkout.update({
        where: { id },
        data: { generationRevision: { increment: 1 } }
      })
    })
    await update
    expect(await read()).toMatchObject({ date: day('2027-03-04'), durationSec: 1800 })
  })

  it('lets one of two changes at the same time win, and saves one without a source', async () => {
    const seen = { sourceDate: '2027-03-01', sourceStartTime: '08:00' }
    const results = await Promise.allSettled(
      ['2027-03-04', '2027-03-05'].map((date) =>
        updatePlannedWorkoutForUser(userId, id, { date, ...seen })
      )
    )
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])

    await updatePlannedWorkoutForUser(userId, id, { date: '2027-03-06' })
    expect((await read()).date).toEqual(day('2027-03-06'))
  })
})

describe('a completed workout (CW-1430)', () => {
  const date = '2027-03-08'
  const refused = {
    statusCode: 409,
    message: 'A completed workout cannot be moved to another day.'
  }

  it.each([
    ['with an activity', false],
    ['marked as done', true]
  ])('%s stays on its day', async (_name, completed) => {
    if (completed) await prisma.plannedWorkout.update({ where: { id }, data: { completed } })
    else {
      await prisma.workout.create({
        data: {
          userId,
          externalId: 'done',
          source: 'manual',
          date: day('2027-03-01'),
          title: 'Ride',
          durationSec: 3600,
          plannedWorkoutId: id
        }
      })
    }
    const structuredWorkout = { steps: [{ type: 'Active', durationSeconds: 1800, power: 0.7 }] }

    await expect(
      updatePlannedWorkoutForUser(userId, id, { date, structuredWorkout })
    ).rejects.toMatchObject(refused)
    await expect(movePlannedWorkoutForUser(userId, id, date)).rejects.toMatchObject(refused)
    expect(await read()).toMatchObject({ date: day('2027-03-01'), structureRevision: 0 })

    await updatePlannedWorkoutForUser(userId, id, { date: '2027-03-01', startTime: '10:00' })
    expect((await read()).startTime).toBe('10:00')
  })
})

it('deletes only the previewed items that are still in range', async () => {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
  vi.stubGlobal('createError', (options: object) => Object.assign(new Error(), options))
  vi.stubGlobal('readValidatedBody', async (event: any, parse: any) => parse(event.body))
  const handler = (await import('../../server/api/workouts/planned/bulk-delete.post'))
    .default as any
  const filters = { startDate: '2027-03-01', endDate: '2027-03-07' }
  await plan({ id: 'moved-away', date: day('2027-03-02') })

  const { ids, counts } = await handler({ body: { ...filters, preview: true } })
  expect(counts.total).toBe(2)
  await plan({ id: 'added-later' })
  await prisma.plannedWorkout.update({
    where: { id: 'moved-away' },
    data: { date: day('2027-04-01') }
  })

  const { deleted } = await handler({ body: { ...filters, ids } })
  expect(deleted.total).toBe(1)
  const left = await prisma.plannedWorkout.findMany({ where: { userId }, orderBy: { id: 'asc' } })
  expect(left.map((workout) => workout.id)).toEqual(['added-later', 'moved-away'])
})

describe('new messages of a workout (CW-1497)', () => {
  const steps = [{ type: 'Active', durationSeconds: 3600, power: { value: 0.7 } }]

  it('keep a newer load and the move that waits for publication', async () => {
    await prisma.plannedWorkout.update({
      where: { id },
      data: {
        externalId: '4711',
        syncStatus: 'PENDING',
        structureRevision: 5,
        structuredWorkout: { steps },
        // Set after the model started, without a new revision
        tss: 85
      }
    })
    const queued = await prisma.syncQueue.create({
      data: {
        userId,
        entityType: 'planned_workout',
        entityId: id,
        operation: 'UPDATE',
        structureRevision: 5,
        payload: {},
        status: 'PENDING',
        attempts: 1
      }
    })

    const write = await writeCanonicalPlannedWorkoutStructure({
      plannedWorkoutId: id,
      expectedStructureRevision: 5,
      source: 'MANUAL_EDIT',
      structure: { steps, messages: [{ timestamp: 10, text: 'Go' }] },
      allowDiagnostics: true,
      messagesOnly: true
    })
    expect(write).toMatchObject({ stale: false, previousSyncStatus: 'PENDING' })
    await requeuePendingPublication(userId, id, write.workout!)

    expect(await read()).toMatchObject({ tss: 85, durationSec: 3600, structureRevision: 6 })
    const queue = await prisma.syncQueue.findMany({ where: { userId } })
    expect(queue).toHaveLength(2)
    expect(queue.find((item) => item.id === queued.id)).toMatchObject({ status: 'SUPERSEDED' })
    expect(queue.find((item) => item.id !== queued.id)).toMatchObject({
      status: 'PENDING',
      operation: 'UPDATE',
      structureRevision: 6
    })
  })
})

describe('the neighbors of a planned workout (CW-1497)', () => {
  const neighbors = async (workoutId: string) => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('getRouterParam', () => workoutId)
    try {
      const { default: handler } =
        await import('../../server/api/workouts/planned/[id]/neighbors.get')
      const { previous, next } = await (handler as any)({})
      return [previous?.id ?? null, next?.id ?? null]
    } finally {
      vi.unstubAllGlobals()
    }
  }

  it('follow the clock of a day and leave out saved templates', async () => {
    const template = await prisma.trainingPlan.create({
      data: {
        userId,
        name: 'Template',
        isTemplate: true,
        strategy: 'LINEAR',
        blocks: {
          create: {
            order: 1,
            name: 'Base',
            type: 'BASE',
            primaryFocus: 'AEROBIC_ENDURANCE',
            startDate: new Date(0),
            durationWeeks: 1,
            weeks: {
              create: {
                weekNumber: 1,
                startDate: new Date(0),
                endDate: new Date(0),
                volumeTargetMinutes: 0,
                tssTarget: 0
              }
            }
          }
        }
      },
      include: { blocks: { include: { weeks: true } } }
    })
    await plan({
      id: 'schedule-template',
      date: new Date(0),
      trainingWeekId: template.blocks[0]!.weeks[0]!.id
    })
    // The ids are in the opposite order of the times.
    await plan({ id: 'planned-schedule-c', startTime: '18:00' })
    await plan({ id: 'planned-schedule-b', startTime: null })
    await plan({ id: 'planned-schedule-a', date: day('2027-03-02'), startTime: '07:00' })

    expect(await neighbors(id)).toEqual([null, 'planned-schedule-c'])
    expect(await neighbors('planned-schedule-c')).toEqual([id, 'planned-schedule-b'])
    expect(await neighbors('planned-schedule-b')).toEqual([
      'planned-schedule-c',
      'planned-schedule-a'
    ])
    expect(await neighbors('planned-schedule-a')).toEqual(['planned-schedule-b', null])
    expect(await neighbors('schedule-template')).toEqual([null, null])
  })
})
