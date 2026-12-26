import { createError } from 'h3'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  clearFuturePlanWorkouts,
  preparePlannedWorkoutForUser,
  removeGeneratedPlannedWorkouts,
  schedulePreparedPlannedWorkouts
} from '../../server/utils/planned-workout-service'
import { readPlanRevision } from '../../server/utils/plans/plan-revision'
import {
  beginStructureGenerationRun,
  supersedeActiveStructureGenerationRuns
} from '../../server/utils/structure-generation-run'
import { trainingPlanRepository } from '../../server/utils/repositories/trainingPlanRepository'
import { getServerSession } from '../../server/utils/session'
import { dispatchTask } from '../../server/utils/task-dispatcher'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/session', () => ({ getServerSession: vi.fn() }))
vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getRouterParam', (event: any) => event.id)
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', createError)

const userId = 'plan-scheduling-user'
const DAY_MS = 24 * 60 * 60 * 1000
const today = new Date(new Date().toISOString().slice(0, 10))
const inDays = (days: number) => new Date(today.getTime() + days * DAY_MS)
const clear = async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
}
const planned = (id: string, days: number, values: object = {}) => ({
  id,
  userId,
  externalId: `local-${id}`,
  date: inDays(days),
  title: id,
  type: 'Ride',
  durationSec: 3600,
  managedBy: 'COACH_WATTS',
  ...values
})
const calendar = async () =>
  (await prisma.plannedWorkout.findMany({ where: { userId }, orderBy: { date: 'asc' } })).map(
    (workout) => [workout.title, (workout.date.getTime() - today.getTime()) / DAY_MS]
  )

beforeEach(async () => {
  vi.clearAllMocks()
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'plan-scheduling@example.test' } })
  await prisma.integration.create({
    data: { userId, provider: 'intervals', accessToken: 'token', externalUserId: 'i1' }
  })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

describe('replacing the calendar with a library plan (CW-1425)', () => {
  const prepare = () =>
    Promise.all(
      [1, 2, 3].map((days) =>
        preparePlannedWorkoutForUser(userId, {
          date: inDays(days).toISOString(),
          title: `new-${days}`,
          type: 'Ride',
          durationSec: 1800,
          structuredWorkout: {
            steps: [{ type: 'Active', durationSeconds: 1800, power: { value: 0.8, units: '%' } }]
          }
        })
      )
    )

  beforeEach(async () => {
    await prisma.plannedWorkout.createMany({
      data: [
        planned('past', -1),
        planned('done', 1, { completed: true, completionStatus: 'COMPLETED' }),
        planned('published', 1, { externalId: '101' }),
        planned('imported', 2, { externalId: '102', managedBy: 'USER' }),
        planned('race', 3, { externalId: '103', managedBy: 'USER', category: 'RACE_A' }),
        planned('listed race', 4, { externalId: '104', managedBy: 'USER' })
      ]
    })
    await prisma.event.create({
      data: {
        userId,
        source: 'intervals',
        externalId: '104',
        title: 'listed race',
        type: 'Ride',
        date: inDays(4)
      }
    })
  })

  it('swaps the open workouts and queues the changes for Intervals.icu', async () => {
    const result = await schedulePreparedPlannedWorkouts(userId, await prepare(), {
      replaceFrom: today
    })

    expect(result).toEqual({ deletedCount: 2, createdCount: 3 })
    expect((await calendar()).map(([title]) => title).sort()).toEqual(
      ['done', 'listed race', 'new-1', 'new-2', 'new-3', 'past', 'race'].sort()
    )
    const queue = await prisma.syncQueue.findMany({ where: { userId } })
    expect(queue.filter((item) => item.operation === 'CREATE')).toHaveLength(3)
    expect(
      queue
        .filter((item) => item.operation === 'DELETE')
        .map((item: any) => item.payload.externalId)
        .sort()
    ).toEqual(['101', '102'])
    expect(dispatchTask).toHaveBeenCalledWith('process-sync-queue', {})
  })

  it('leaves the calendar as it was when a new workout cannot be saved', async () => {
    const before = await calendar()
    const prepared = await prepare()
    prepared[1]!.data.externalId = prepared[0]!.data.externalId

    await expect(
      schedulePreparedPlannedWorkouts(userId, prepared, { replaceFrom: today })
    ).rejects.toThrow()

    expect(await calendar()).toEqual(before)
    expect(await prisma.syncQueue.count({ where: { userId } })).toBe(0)
    expect(dispatchTask).not.toHaveBeenCalled()
  })
})

it('deletes the race of a template with its weeks', async () => {
  const template = await prisma.trainingPlan.create({
    data: {
      userId,
      isTemplate: true,
      status: 'ACTIVE',
      blocks: {
        create: {
          order: 1,
          name: 'Peak',
          type: 'PEAK',
          primaryFocus: 'VO2_MAX',
          durationWeeks: 1,
          startDate: new Date(0),
          weeks: {
            create: {
              weekNumber: 1,
              startDate: new Date(0),
              endDate: new Date(0),
              volumeTargetMinutes: 60,
              tssTarget: 50
            }
          }
        }
      }
    },
    include: { blocks: { include: { weeks: true } } }
  })
  const trainingWeekId = template.blocks[0]!.weeks[0]!.id
  await prisma.plannedWorkout.create({
    data: planned('race', 0, { date: new Date(0), category: 'RACE_A', trainingWeekId })
  })

  await prisma.$transaction((tx) => removeGeneratedPlannedWorkouts(tx, userId, [trainingWeekId]))

  expect(await calendar()).toEqual([])
})

it('makes room for a copied week in an active plan (CW-1425)', async () => {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
  const week = (id: string, weekNumber: number, days: number) => ({
    id,
    weekNumber,
    startDate: inDays(days),
    endDate: inDays(days + 6),
    volumeTargetMinutes: 60,
    tssTarget: 50
  })
  await prisma.trainingPlan.create({
    data: {
      id: 'plan-scheduling-plan',
      userId,
      startDate: inDays(7),
      targetDate: inDays(20),
      blocks: {
        create: {
          id: 'plan-scheduling-block',
          order: 1,
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          startDate: inDays(7),
          durationWeeks: 2,
          weeks: { create: [week('ps-week-1', 1, 7), week('ps-week-2', 2, 14)] }
        }
      }
    }
  })
  const dayIndex = (inDays(14).getUTCDay() + 6) % 7
  await prisma.plannedWorkout.createMany({
    data: [
      planned('open', 14, { trainingWeekId: 'ps-week-2', dayIndex, externalId: '201' }),
      planned('done', 14, { trainingWeekId: 'ps-week-2', dayIndex, completed: true })
    ]
  })
  const sent = (id: string) => ({
    id,
    dayIndex,
    weekIndex: 2,
    title: id,
    type: 'Ride',
    durationSec: 3600,
    tss: 40,
    category: 'Workout',
    structuredWorkout: null
  })
  const sentWeek = (id: string, weekNumber: number, workouts: object[] = []) => ({
    id,
    weekNumber,
    volumeTargetMinutes: 60,
    tssTarget: 50,
    workouts
  })

  const handler = (await import('../../server/api/library/plans/[id]/architect.patch'))
    .default as any
  const load = (await import('../../server/api/library/plans/[id]/architect.get')).default as any
  const request = {
    id: 'plan-scheduling-plan',
    body: {
      revision: (await load({ id: 'plan-scheduling-plan' })).revision,
      blocks: [
        {
          id: 'plan-scheduling-block',
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          durationWeeks: 3,
          order: 1,
          weeks: [
            sentWeek('ps-week-1', 1),
            sentWeek('temp-week', 2, [sent('temp-copy')]),
            sentWeek('ps-week-2', 3, [sent('open'), sent('done')])
          ]
        }
      ]
    }
  }
  // The editor repeats a save whose answer it did not get, even while the first one runs (CW-1446)
  const [{ idMap, revision }, second] = await Promise.all([handler(request), handler(request)])
  expect(second).toEqual({ success: true, idMap, revision })
  expect(await handler(request)).toEqual({ success: true, idMap, revision })
  // Another tab with the plan from before this save (CW-1441)
  const otherTab = structuredClone(request)
  otherTab.body.blocks[0]!.weeks.splice(1, 1)
  await expect(handler(otherTab)).rejects.toMatchObject({ statusCode: 409 })
  expect((await load({ id: 'plan-scheduling-plan' })).revision).toBe(revision)

  // A page from before the release sends no revision, and repeats its save the same way
  const { revision: _revision, ...body } = request.body
  expect((await handler({ ...request, body })).idMap).toEqual(idMap)

  expect((await calendar()).sort()).toEqual([
    ['done', 14],
    ['open', 21],
    ['temp-copy', 14]
  ])
  // The finished workout belongs to the week that has its day now.
  expect(await prisma.plannedWorkout.findUnique({ where: { id: 'done' } })).toMatchObject({
    trainingWeekId: idMap['temp-week']
  })
  expect(
    await prisma.trainingPlan.findUnique({ where: { id: 'plan-scheduling-plan' } })
  ).toMatchObject({ targetDate: inDays(27) })
  // Requests that ran at the same time may both have queued the update, which does no harm
  expect(
    await prisma.syncQueue.findMany({
      where: { userId },
      distinct: ['operation', 'entityId'],
      select: { operation: true, entityId: true }
    })
  ).toEqual([{ operation: 'UPDATE', entityId: 'open' }])
})

it('waits for a workout that is being completed before it moves the week (CW-1446)', async () => {
  vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
  const week = { weekNumber: 1, volumeTargetMinutes: 60, tssTarget: 50 }
  await prisma.trainingPlan.create({
    data: {
      id: 'plan-scheduling-race',
      userId,
      startDate: today,
      blocks: {
        create: {
          id: 'psr-block',
          order: 1,
          name: 'Base',
          type: 'BASE',
          primaryFocus: 'AEROBIC_ENDURANCE',
          startDate: today,
          durationWeeks: 1,
          weeks: { create: { ...week, id: 'psr-week', startDate: today, endDate: inDays(6) } }
        }
      }
    }
  })
  const dayIndex = (today.getUTCDay() + 6) % 7
  await prisma.plannedWorkout.create({
    data: planned('ride', 0, { trainingWeekId: 'psr-week', dayIndex })
  })
  const handler = (await import('../../server/api/library/plans/[id]/architect.patch'))
    .default as any
  const ride = {
    id: 'ride',
    dayIndex,
    weekIndex: 2,
    title: 'ride',
    type: 'Ride',
    durationSec: 3600,
    tss: 40,
    category: 'Workout',
    structuredWorkout: null
  }

  let saved: Promise<unknown> | undefined
  await prisma.$transaction(async (tx) => {
    await tx.plannedWorkout.update({ where: { id: 'ride' }, data: { completed: true } })
    saved = handler({
      id: 'plan-scheduling-race',
      body: {
        blocks: [
          {
            id: 'psr-block',
            name: 'Base',
            type: 'BASE',
            primaryFocus: 'AEROBIC_ENDURANCE',
            durationWeeks: 2,
            order: 1,
            weeks: [
              { ...week, id: 'temp-first', workouts: [] },
              { ...week, id: 'psr-week', weekNumber: 2, workouts: [ride] }
            ]
          }
        ]
      }
    })
    // Until the save waits for this transaction
    await vi.waitFor(async () => {
      const [{ waiting }] = await prisma.$queryRaw<[{ waiting: number }]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(waiting).toBeGreaterThan(0)
    }, 4000)
  })
  await saved

  expect(await calendar()).toEqual([['ride', 0]])
})

describe('new steps from the plan editor (CW-1446)', () => {
  const week = { weekNumber: 1, volumeTargetMinutes: 60, tssTarget: 50 }
  const block = {
    id: 'pss-block',
    order: 1,
    name: 'Base',
    type: 'BASE',
    primaryFocus: 'AEROBIC_ENDURANCE',
    durationWeeks: 1
  }
  const steps = [{ type: 'Active', durationSeconds: 1800, power: { value: 0.8, units: '%' } }]
  const save = async (changes: object = {}, revision?: string) => {
    const handler = (await import('../../server/api/library/plans/[id]/architect.patch'))
      .default as any
    const workout = {
      id: 'steps',
      dayIndex: (today.getUTCDay() + 6) % 7,
      weekIndex: 1,
      title: 'steps',
      type: 'Ride',
      durationSec: 1800,
      tss: 0,
      category: 'Workout',
      structuredWorkout: { steps },
      ...changes
    }
    return handler({
      id: 'plan-scheduling-steps',
      body: {
        revision,
        blocks: [{ ...block, weeks: [{ ...week, id: 'pss-week', workouts: [workout] }] }]
      }
    })
  }

  beforeEach(async () => {
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
    const dates = { startDate: today, endDate: inDays(6) }
    await prisma.trainingPlan.create({
      data: {
        id: 'plan-scheduling-steps',
        userId,
        startDate: today,
        blocks: {
          create: {
            ...block,
            startDate: today,
            weeks: { create: { ...week, id: 'pss-week', ...dates } }
          }
        }
      }
    })
    await prisma.plannedWorkout.create({
      data: planned('steps', 0, { trainingWeekId: 'pss-week', syncStatus: 'PENDING' })
    })
  })

  it('keep the queued first publication of the workout', async () => {
    const read = () => prisma.plannedWorkout.findUniqueOrThrow({ where: { id: 'steps' } })
    const before = await read()
    await prisma.syncQueue.create({
      data: {
        userId,
        entityType: 'planned_workout',
        entityId: 'steps',
        operation: 'CREATE',
        structureRevision: before.structureRevision,
        payload: {},
        status: 'PENDING'
      }
    })

    await save()

    const { structureRevision } = await read()
    expect(structureRevision).toBe(before.structureRevision + 1)
    expect(await prisma.syncQueue.findMany({ where: { userId } })).toMatchObject([
      { operation: 'CREATE', status: 'PENDING', structureRevision }
    ])
  })

  it('are published again by a repeated save, when the first one ended too early (CW-1460)', async () => {
    const revision = await readPlanRevision(prisma, 'plan-scheduling-steps')
    await prisma.plannedWorkout.update({
      where: { id: 'steps' },
      data: { externalId: '4711', syncStatus: 'SYNCED' }
    })
    const queued = () => prisma.syncQueue.findMany({ where: { userId } })

    await save({}, revision)
    expect(await queued()).toMatchObject([{ operation: 'UPDATE', status: 'PENDING' }])
    await prisma.syncQueue.deleteMany({ where: { userId } })

    await save({}, revision)
    const { structureRevision, syncStatus } = await prisma.plannedWorkout.findUniqueOrThrow({
      where: { id: 'steps' }
    })
    expect(syncStatus).toBe('PENDING')
    expect(await queued()).toMatchObject([
      { operation: 'UPDATE', status: 'PENDING', structureRevision }
    ])
  })

  it('leave a stopped generation to a repeated save to start again (CW-1460)', async () => {
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'task-run' } as any)
    const revision = await readPlanRevision(prisma, 'plan-scheduling-steps')
    await prisma.workoutStructureGenerationRun.create({
      data: {
        plannedWorkoutId: 'steps',
        userId,
        mode: 'generate',
        generationRevision: 0,
        idempotencyKey: 'plan-scheduling-restart-run'
      }
    })
    const longer = { structuredWorkout: null, durationSec: 5400 }
    const statuses = async () =>
      (
        await prisma.workoutStructureGenerationRun.findMany({
          where: { plannedWorkoutId: 'steps' },
          orderBy: { createdAt: 'asc' }
        })
      ).map(({ status }) => status)

    await save(longer, revision)
    expect(await statuses()).toEqual(['SUPERSEDED', 'PENDING'])
    await prisma.workoutStructureGenerationRun.deleteMany({
      where: { plannedWorkoutId: 'steps', status: 'PENDING' }
    })

    await save(longer, revision)
    expect(await statuses()).toEqual(['SUPERSEDED', 'PENDING'])
    await save(longer, revision)
    expect(await statuses()).toEqual(['SUPERSEDED', 'PENDING'])

    // The new run was saved, but its request ended before the job was started (CW-1476).
    const [, job, options] = vi.mocked(dispatchTask).mock.lastCall as any
    vi.mocked(dispatchTask).mockClear()
    await save(longer, revision)
    expect(dispatchTask).not.toHaveBeenCalled()
    await prisma.workoutStructureGenerationRun.updateMany({
      where: { plannedWorkoutId: 'steps', status: 'PENDING' },
      data: { triggerRunId: null }
    })
    await save(longer, revision)
    expect(dispatchTask).toHaveBeenCalledExactlyOnceWith(
      'generate-structured-workout',
      { ...job, requestedAt: expect.any(String) },
      options
    )
    expect(await statuses()).toEqual(['SUPERSEDED', 'PENDING'])
  })

  it('leave a generation alone that was requested after the save (CW-1476)', async () => {
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'task-run' } as any)
    const begin = () =>
      beginStructureGenerationRun({
        plannedWorkoutId: 'steps',
        userId,
        mode: 'generate',
        source: 'api'
      })
    const { runId } = await begin()
    await supersedeActiveStructureGenerationRuns('steps')
    const restart = (structureRevision: number) =>
      beginStructureGenerationRun({
        plannedWorkoutId: 'steps',
        userId,
        mode: 'generate',
        source: 'api',
        restartOf: { runId, structureRevision }
      })

    // The steps were written since
    expect(await restart(7)).toBeNull()

    const newer = await begin()
    expect(await restart(0)).toBeNull()
    expect(
      await prisma.workoutStructureGenerationRun.findUniqueOrThrow({ where: { id: newer.runId } })
    ).toMatchObject({ status: 'PENDING' })

    await prisma.workoutStructureGenerationRun.delete({ where: { id: newer.runId } })
    expect(await restart(0)).toMatchObject({ generationRevision: newer.generationRevision + 1 })
  })

  describe('and the comparison with the plan (CW-1460)', () => {
    beforeEach(async () => {
      await prisma.workout.create({
        data: {
          id: 'pss-done',
          userId,
          externalId: 'pss-done',
          source: 'manual',
          title: 'Done',
          date: today,
          durationSec: 1800,
          plannedWorkoutId: 'steps'
        }
      })
      await prisma.planAdherence.create({
        data: { workoutId: 'pss-done', plannedWorkoutId: 'steps', analysisStatus: 'COMPLETED' }
      })
    })
    const comparisons = () => prisma.planAdherence.count({ where: { plannedWorkoutId: 'steps' } })

    it('discard it in the transaction of the save', async () => {
      const discard = vi
        .spyOn(prisma.planAdherence, 'deleteMany')
        .mockResolvedValueOnce({ count: 0 })
      await save()
      discard.mockRestore()

      expect(await comparisons()).toBe(0)
    })

    it('do not block an analysis that takes it at the same time', async () => {
      let saved: Promise<unknown> | undefined
      await prisma.$transaction(async (tx) => {
        await tx.planAdherence.update({
          where: { workoutId: 'pss-done' },
          data: { analysisStatus: 'PROCESSING' }
        })
        saved = save()
        saved.catch(() => {})
        await vi.waitFor(async () => {
          const { structureRevision } = await prisma.plannedWorkout.findUniqueOrThrow({
            where: { id: 'steps' }
          })
          expect(structureRevision).toBe(1)
        }, 4000)
        // As the foreign key of a new comparison does
        await tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "id" = 'steps' FOR KEY SHARE`
      })

      expect(await saved).toMatchObject({ success: true })
      expect(await comparisons()).toBe(0)
    })
  })

  it('wait for a generation that starts, without a deadlock', async () => {
    const run = await prisma.workoutStructureGenerationRun.create({
      data: {
        plannedWorkoutId: 'steps',
        userId,
        mode: 'generate',
        generationRevision: 0,
        idempotencyKey: 'plan-scheduling-steps-run'
      }
    })

    let saved: Promise<unknown> | undefined
    // In the order of `beginStructureGenerationRun`
    await prisma.$transaction(async (tx) => {
      await tx.workoutStructureGenerationRun.update({
        where: { id: run.id },
        data: { status: 'SUPERSEDED' }
      })
      saved = save()
      saved.catch(() => {})
      await vi.waitFor(async () => {
        const [{ waiting }] = await prisma.$queryRaw<[{ waiting: number }]>`
          SELECT count(*)::int AS waiting FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`
        expect(waiting).toBeGreaterThan(0)
      }, 4000)
      await tx.plannedWorkout.update({
        where: { id: 'steps' },
        data: { generationRevision: { increment: 1 } }
      })
    })

    expect(await saved).toMatchObject({ success: true })
  })
})

describe('dates and generated weeks of a plan (CW-1450)', () => {
  const createPlan = (status: string) =>
    prisma.trainingPlan.create({
      data: {
        userId,
        status,
        startDate: today,
        targetDate: inDays(27),
        strategy: 'LINEAR',
        blocks: {
          create: [0, 1].map((index) => ({
            order: index + 1,
            name: `Block ${index + 1}`,
            type: 'BASE',
            primaryFocus: 'AEROBIC_ENDURANCE',
            startDate: inDays(index * 7),
            durationWeeks: 1,
            weeks: {
              create: {
                weekNumber: 1,
                startDate: inDays(index * 7),
                endDate: inDays(index * 7 + 6),
                volumeTargetMinutes: 300,
                tssTarget: 200
              }
            }
          }))
        }
      },
      include: { blocks: { orderBy: { order: 'asc' }, include: { weeks: true } } }
    })
  const dates = async (id: string) => {
    const plan = await prisma.trainingPlan.findUniqueOrThrow({
      where: { id },
      include: { blocks: { orderBy: { order: 'asc' }, include: { weeks: true } } }
    })
    return [
      plan.status,
      plan.startDate,
      ...plan.blocks.flatMap((block) => [
        block.startDate,
        block.weeks[0]!.startDate,
        block.weeks[0]!.endDate
      ])
    ]
  }

  it('moves the blocks and weeks of a draft with its start, and back', async () => {
    const { id } = await createPlan('DRAFT')
    const before = await dates(id)
    const activate = () =>
      trainingPlanRepository.activateDraft(id, userId, { startDate: inDays(14), shiftDays: 14 })

    const activatedAt = await activate()
    expect(activatedAt).toBeInstanceOf(Date)
    const moved = ['ACTIVE', ...[14, 14, 14, 20, 21, 21, 27].map(inDays)]
    expect(await dates(id)).toEqual(moved)

    expect(await activate()).toBeNull()
    expect(await dates(id)).toEqual(moved)

    const revert = (time: Date) => trainingPlanRepository.revertToDraft(id, userId, today, 14, time)
    expect(await revert(activatedAt!)).toBe(true)
    expect(await dates(id)).toEqual(before)
  })

  it('does not revert an activation that another request has resumed (CW-1479)', async () => {
    const { id } = await createPlan('DRAFT')
    const activatedAt = await trainingPlanRepository.activateDraft(id, userId)
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(await trainingPlanRepository.resumeActivation(id, userId)).toBe(true)

    expect(await trainingPlanRepository.revertToDraft(id, userId, today, 0, activatedAt!)).toBe(
      false
    )
    expect((await dates(id))[0]).toBe('ACTIVE')
  })

  it('keeps a draft that is activated while its deletion waits (CW-1479)', async () => {
    const { id } = await createPlan('DRAFT')
    vi.mocked(getServerSession).mockResolvedValue({ user: { id: userId } } as any)
    const { default: remove } = await import('../../server/api/plans/[id].delete')

    let deletion: Promise<unknown>
    await prisma.$transaction(async (tx) => {
      await tx.trainingPlan.update({ where: { id }, data: { status: 'ACTIVE' } })
      deletion = (remove as any)({ id }).catch((error: unknown) => error)
      await new Promise((resolve) => setTimeout(resolve, 300))
    })

    expect(await deletion!).toMatchObject({ statusCode: 400 })
    expect((await dates(id))[0]).toBe('ACTIVE')
  })

  it('clears an ended plan but keeps its races with an event, without the plan', async () => {
    const plan = await createPlan('ACTIVE')
    const trainingWeekId = plan.blocks[0]!.weeks[0]!.id
    await prisma.plannedWorkout.createMany({
      data: [
        planned('ride', 1, { trainingWeekId, managedBy: 'COACH_WATTS' }),
        planned('race', 2, { trainingWeekId, externalId: '900', category: 'RACE_A' }),
        planned('copied race', 3, { trainingWeekId, category: 'RACE_A' })
      ]
    })
    await prisma.event.create({
      data: { userId, source: 'intervals', externalId: '900', title: 'race', date: inDays(2) }
    })

    await expect(
      prisma.$transaction((tx) => clearFuturePlanWorkouts(tx, userId, plan.id, today))
    ).resolves.toMatchObject({ deletedWorkouts: 2 })

    const left = await prisma.plannedWorkout.findMany({ where: { userId } })
    expect(left.map((w) => [w.title, w.trainingWeekId])).toEqual([['race', null]])
  })

  it('ends the generated weeks of the plan that do not name it, and no others', async () => {
    const plan = await createPlan('ACTIVE')
    const [firstWeek, secondWeek] = plan.blocks.map((block) => block.weeks[0]!)
    const other = await createPlan('ACTIVE')
    const weekly = (id: string, start: number, planJson: object) => ({
      id,
      userId,
      weekStartDate: inDays(start),
      weekEndDate: inDays(start + 6),
      status: 'ACTIVE',
      planJson
    })
    await prisma.plannedWorkout.createMany({
      data: [
        planned('of-plan', 1, { trainingWeekId: firstWeek!.id }),
        planned('of-plan-2', 8, { trainingWeekId: secondWeek!.id }),
        planned('without-plan', 9, { externalId: 'ai_gen_x' })
      ]
    })
    await prisma.weeklyTrainingPlan.createMany({
      data: [
        weekly('named', 0, { trainingPlanId: plan.id }),
        weekly('legacy', 0, { days: [] }),
        weekly('of-other', 0, { trainingPlanId: other.id }),
        weekly('standalone', 0, { trainingPlanId: null }),
        weekly('unclear', 7, { days: [] }),
        weekly('later', 14, { days: [] })
      ]
    })

    await prisma.$transaction((tx) => clearFuturePlanWorkouts(tx, userId, plan.id, today))

    const ended = await prisma.weeklyTrainingPlan.findMany({
      where: { userId, status: 'ARCHIVED' },
      orderBy: { id: 'asc' }
    })
    expect(ended.map(({ id }) => id)).toEqual(['legacy', 'named'])
  })
})
