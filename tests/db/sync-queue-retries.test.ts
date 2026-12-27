import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  createIntervalsPlannedWorkout,
  deleteIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout
} from '../../server/utils/intervals'

vi.mock('../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (config: unknown) => config
}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))
vi.mock('../../server/utils/planned-workout-publish-lock', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withPlannedWorkoutPublishLock: (_id: string, run: () => Promise<unknown>) => run()
}))
vi.mock('../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  updateIntervalsPlannedWorkout: vi.fn(),
  createIntervalsPlannedWorkout: vi.fn(async () => ({ id: 900 })),
  deleteIntervalsPlannedWorkout: vi.fn()
}))

const userId = 'sync-queue-user'
const workoutId = 'sync-queue-workout'
const update = vi.mocked(updateIntervalsPlannedWorkout)

const run = async (payload = {}) => {
  const { processSyncQueueTask } = await import('../../trigger/process-sync-queue')
  await (processSyncQueueTask as any).run(payload)
}
const queued = (operation = 'UPDATE') =>
  prisma.syncQueue.findFirstOrThrow({ where: { userId, operation } })
const queue = (operation = 'UPDATE') =>
  prisma.syncQueue.create({
    data: {
      userId,
      entityType: 'planned_workout',
      entityId: operation === 'DELETE' ? 'deleted-workout' : workoutId,
      operation,
      payload: { externalId: operation === 'DELETE' ? '456' : '123' }
    }
  })
const setSync = (importPlannedWorkouts: boolean) =>
  prisma.integration.updateMany({
    where: { userId },
    data: { settings: { importPlannedWorkouts } }
  })
const hoursPass = async (hours: number) => {
  const { id, lastAttempt } = await queued()
  await prisma.syncQueue.update({
    where: { id },
    data: { lastAttempt: new Date(lastAttempt!.getTime() - hours * 3_600_000) }
  })
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  update.mockRejectedValue(new Error('Intervals API error: 503'))
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: {
      id: userId,
      email: 'sync-queue@example.test',
      integrations: { create: { provider: 'intervals', accessToken: 'token' } },
      plannedWorkouts: {
        create: {
          id: workoutId,
          externalId: '123',
          date: new Date('2026-12-22T00:00:00Z'),
          title: 'Steady ride',
          type: 'Ride',
          syncStatus: 'PENDING'
        }
      }
    }
  })
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
})

describe('the Intervals.icu queue', () => {
  it('spaces out three attempts', async () => {
    await queue()
    await run()
    await run()
    expect(update).toHaveBeenCalledTimes(1)
    await hoursPass(1)
    await run()
    expect(update).toHaveBeenCalledTimes(2)
    await hoursPass(1)
    await run()
    expect(update).toHaveBeenCalledTimes(2)
    await hoursPass(6)
    await run()
    expect(await queued()).toMatchObject({ status: 'FAILED', attempts: 3 })
  })

  it.each([
    ['the same version', 'UPDATE', 1, 'PENDING', 'FAILED'],
    ['a newer edit, which has its own item', 'UPDATE', 2, 'PENDING', 'PENDING'],
    ['an edit that left it to the first publication', 'CREATE', 2, 'PENDING', 'FAILED'],
    ['a version that got out before the stop', 'UPDATE', 1, 'SYNCED', 'SYNCED']
  ])(
    'shows that the last attempt was interrupted: %s',
    async (_name, operation, structureRevision, syncStatus, expected) => {
      await prisma.plannedWorkout.update({
        where: { id: workoutId },
        data: {
          structureRevision,
          syncStatus,
          ...(operation === 'CREATE' && { externalId: 'ai-gen-1' })
        }
      })
      const { id } = await queue(operation)
      await prisma.syncQueue.update({
        where: { id },
        data: {
          status: 'PROCESSING',
          attempts: 2,
          structureRevision: 1,
          lastAttempt: new Date(Date.now() - 3_600_000)
        }
      })
      await run()
      expect(await queued(operation)).toMatchObject({ status: 'FAILED', attempts: 3 })
      expect(
        await prisma.plannedWorkout.findUniqueOrThrow({ where: { id: workoutId } })
      ).toMatchObject({ syncStatus: expected })
    }
  )

  it('publishes a skipped workout only once it is planned again (CW-1511)', async () => {
    const save = (data: object) => prisma.plannedWorkout.update({ where: { id: workoutId }, data })
    await save({ externalId: 'ai-gen-1', completionStatus: 'SKIPPED' })
    const item = await queue('CREATE')
    await run()
    expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()
    expect(await queued('CREATE')).toMatchObject({ status: 'PENDING', attempts: 0 })

    // Skipped after the run had looked for the workouts that wait
    const { processSyncQueueItem } = await import('../../server/utils/intervals-sync')
    await expect(processSyncQueueItem(item)).resolves.toBe(false)
    expect(createIntervalsPlannedWorkout).not.toHaveBeenCalled()

    await save({ completionStatus: 'PENDING' })
    await run()
    expect(createIntervalsPlannedWorkout).toHaveBeenCalledTimes(1)
    expect(await queued('CREATE')).toMatchObject({ status: 'COMPLETED' })
  })

  it('still updates the event of a skipped workout', async () => {
    await prisma.plannedWorkout.update({
      where: { id: workoutId },
      data: { completionStatus: 'SKIPPED' }
    })
    update.mockResolvedValue({ id: 123 } as any)
    await queue()
    await run()
    expect(await queued()).toMatchObject({ status: 'COMPLETED' })
  })

  it('shows that the last attempt for a race was interrupted', async () => {
    const race = await prisma.event.create({
      data: { userId, title: 'Race', date: new Date('2027-01-10'), syncStatus: 'PENDING' }
    })
    await prisma.syncQueue.create({
      data: {
        userId,
        entityType: 'racing_event',
        entityId: race.id,
        operation: 'UPDATE',
        payload: {},
        status: 'PROCESSING',
        attempts: 2,
        lastAttempt: new Date(Date.now() - 3_600_000)
      }
    })
    await run()
    expect(await prisma.event.findUniqueOrThrow({ where: { id: race.id } })).toMatchObject({
      syncStatus: 'FAILED'
    })
  })

  it('does not let an athlete who asks for a sync wait', async () => {
    await queue()
    await run()
    update.mockResolvedValue({ id: 123 } as any)
    await run({ retryUserId: 'someone-else' })
    expect(await queued()).toMatchObject({ status: 'PENDING' })
    await run({ retryUserId: userId })
    expect(await queued()).toMatchObject({ status: 'COMPLETED' })
    expect(
      await prisma.plannedWorkout.findUniqueOrThrow({ where: { id: workoutId } })
    ).toMatchObject({ syncStatus: 'SYNCED' })
  })

  it('sends nothing of others while an athlete waits for a sync', async () => {
    update.mockResolvedValue({ id: 123 } as any)
    await queue()
    await run({ retryUserId: 'someone-else' })
    expect(await queued()).toMatchObject({ status: 'PENDING', attempts: 0 })
    await run()
    expect(await queued()).toMatchObject({ status: 'COMPLETED' })
  })

  it('leaves changes of long ago to a sync that the athlete starts', async () => {
    update.mockResolvedValue({ id: 123 } as any)
    const { id } = await queue()
    const longAgo = new Date(Date.now() - 8 * 24 * 3_600_000)
    await prisma.syncQueue.update({
      where: { id },
      data: { createdAt: longAgo, updatedAt: longAgo }
    })
    await run()
    await run({ retryUserId: 'someone-else' })
    expect(update).not.toHaveBeenCalled()
    expect(await queued()).toMatchObject({ status: 'PENDING', attempts: 0 })

    await run({ retryUserId: userId })
    expect(await queued()).toMatchObject({ status: 'COMPLETED' })
  })

  it('goes on with a change of long ago that was tried lately', async () => {
    const { id } = await queue()
    const longAgo = new Date(Date.now() - 8 * 24 * 3_600_000)
    await prisma.syncQueue.update({
      where: { id },
      data: { createdAt: longAgo, updatedAt: longAgo }
    })
    await run({ retryUserId: userId })
    expect(await queued()).toMatchObject({ status: 'PENDING', attempts: 1 })
    await hoursPass(1)
    await run()
    expect(update).toHaveBeenCalledTimes(2)
  })

  it('sends only removals while the sync of planned workouts is off', async () => {
    update.mockResolvedValue({ id: 123 } as any)
    await queue()
    await queue('DELETE')
    await setSync(false)
    await run()
    expect(update).not.toHaveBeenCalled()
    expect(await queued()).toMatchObject({ status: 'PENDING', attempts: 0, lastAttempt: null })
    expect(deleteIntervalsPlannedWorkout).toHaveBeenCalledTimes(1)
    expect(await queued('DELETE')).toMatchObject({ status: 'COMPLETED' })

    await setSync(true)
    await run()
    expect(await queued()).toMatchObject({ status: 'COMPLETED' })
  })
})
