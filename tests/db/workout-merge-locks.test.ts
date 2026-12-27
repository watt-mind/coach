import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { promoteBestDuplicate } from '../../server/utils/duplicate-promotion'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { deduplicationService } from '../../server/utils/services/deduplicationService'
import { WhoopService } from '../../server/utils/services/whoopService'
import {
  linkWorkoutToPairedPlannedWorkout,
  unlinkFromPlan
} from '../../server/utils/planned-workout-linking'
import { GarminService } from '../../server/utils/services/garminService'
import { lockUser } from '../../server/utils/user-lock'

const userId = 'merge-locks-user'

vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
vi.stubGlobal('defineRouteMeta', () => {})
vi.stubGlobal('getRouterParam', (event: any, key: string) => event.context.params[key])
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
vi.stubGlobal('recalculateStressAfterDate', async () => {})
vi.mock('../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'merge-locks-user' } })
}))
vi.mock('../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'merge-locks-user' })
}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))

let handler: (event: unknown) => Promise<unknown>
let unlinkHandler: typeof handler
let promoteHandler: typeof handler
let linkHandler: typeof handler
let deleteGoalHandler: typeof handler
const merge = (primaryWorkoutId: string, secondaryWorkoutId: string) =>
  handler({ body: { primaryWorkoutId, secondaryWorkoutId } })
const visible = async () =>
  (await prisma.workout.findMany({ where: { userId, isDuplicate: false } })).map(({ id }) => id)
const clear = () => prisma.user.deleteMany({ where: { id: userId } })

const untilBlocked = () =>
  vi.waitFor(
    async () => {
      const waiting = await prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(waiting).toHaveLength(1)
    },
    { timeout: 3000 }
  )

describe('merging and deleting workouts at the same time (CW-1465)', () => {
  beforeAll(async () => {
    handler = (await import('../../server/api/workouts/merge.post')).default as any
    unlinkHandler = (await import('../../server/api/workouts/[id]/unlink.post')).default as any
    promoteHandler = (await import('../../server/api/workouts/[id]/promote.post')).default as any
    linkHandler = (await import('../../server/api/workouts/[id]/link.post')).default as any
    deleteGoalHandler = (await import('../../server/api/goals/[id].delete')).default as any
  }, 30_000)
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'merge-locks@example.test' } })
    await prisma.workout.createMany({
      data: ['a', 'b', 'c'].map((name) => ({
        id: `merge-locks-${name}`,
        userId,
        source: 'intervals',
        externalId: name,
        type: 'Ride',
        title: name,
        date: new Date('2026-11-20T08:00:00Z'),
        durationSec: 3600
      }))
    })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })
  const [a, b, c] = ['a', 'b', 'c'].map((name) => `merge-locks-${name}`) as [string, string, string]

  it('does not hide a workout behind one that is being deleted', async () => {
    let merging: Promise<unknown> | undefined
    await prisma.$transaction(async (tx) => {
      await promoteBestDuplicate(tx, { id: a, userId })
      merging = merge(a, b).catch((error) => error)
      await untilBlocked()
      await tx.workout.delete({ where: { id: a } })
    })

    expect(await merging).toMatchObject({ statusCode: 404 })
    expect((await visible()).sort()).toEqual([b, c])
  })

  it('shows the copy that was hidden while the deletion waited', async () => {
    let deletion: Promise<unknown> | undefined
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      deletion = IntervalsService.deleteActivity(userId, 'a')
      deletion.catch(() => {})
      await untilBlocked()
      await tx.workout.update({ where: { id: b }, data: { isDuplicate: true, duplicateOf: a } })
    })
    await deletion

    expect((await visible()).sort()).toEqual([b, c])
  })

  it('does not hide a copy that the athlete separated while the merge waited', async () => {
    const workouts = await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
    const group = { bestWorkoutId: a, toDelete: [b], workouts } as any
    let merging: ReturnType<typeof deduplicationService.mergeDuplicateGroup> | undefined
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      merging = deduplicationService.mergeDuplicateGroup(group)
      await untilBlocked()
      await tx.workout.update({ where: { id: b }, data: { separatedFromIds: [a] } })
    })

    expect(await merging).toMatchObject({ skipped: true })
    expect((await visible()).sort()).toEqual([a, b, c])
  })

  it('does not show a workout again that the athlete merged while the job waited', async () => {
    const workouts = await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
    for (const group of [
      { bestWorkoutId: a, toDelete: [b], workouts },
      { bestWorkoutId: b, toDelete: [a], workouts }
    ]) {
      await merge(c, a)
      expect(await deduplicationService.mergeDuplicateGroup(group)).toMatchObject({ skipped: true })
      expect((await visible()).sort()).toEqual([b, c])
    }
  })

  describe('with a plan (CW-1482)', () => {
    const planId = 'merge-locks-plan'
    const plan = () => prisma.plannedWorkout.findUniqueOrThrow({ where: { id: planId } })
    beforeEach(async () => {
      await prisma.plannedWorkout.create({
        data: {
          id: planId,
          userId,
          externalId: planId,
          date: new Date('2026-11-20T00:00:00Z'),
          title: 'Ride',
          type: 'Ride'
        }
      })
    })

    it('unlinks and promotes a copy at the same time', async () => {
      const event = (id: string) => ({ context: { params: { id } }, body: {} })
      for (let round = 0; round < 5; round++) {
        await prisma.workout.update({
          where: { id: a },
          data: { isDuplicate: false, duplicateOf: null, plannedWorkoutId: planId }
        })
        await prisma.workout.update({
          where: { id: b },
          data: { isDuplicate: true, duplicateOf: a, plannedWorkoutId: planId }
        })
        await expect(
          Promise.all([unlinkHandler(event(a)), promoteHandler(event(b))])
        ).resolves.toEqual([{ success: true }, { success: true }])
      }
    })

    it('waits for the athlete lock before it unlinks', async () => {
      await prisma.workout.update({ where: { id: a }, data: { plannedWorkoutId: planId } })
      let unlinking: Promise<unknown> | undefined
      await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        unlinking = unlinkHandler({ context: { params: { id: a } }, body: {} })
        unlinking.catch(() => {})
        await untilBlocked()
        // Would wait for the unlinking if that had locked the workout already
        await tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = ${a} FOR UPDATE NOWAIT`
      })
      await expect(unlinking).resolves.toEqual({ success: true })
    })

    it('reopens a plan that was linked while the WHOOP deletion waited', async () => {
      await prisma.workout.update({ where: { id: a }, data: { source: 'whoop' } })
      let deletion: Promise<unknown> | undefined
      await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        deletion = WhoopService.deleteWorkout(userId, 'a')
        deletion.catch(() => {})
        await untilBlocked()
        await tx.workout.update({ where: { id: a }, data: { plannedWorkoutId: planId } })
        await tx.plannedWorkout.update({
          where: { id: planId },
          data: { completed: true, completionStatus: 'COMPLETED' }
        })
      })
      await deletion

      expect(await plan()).toMatchObject({ completed: false, completionStatus: 'PENDING' })
    })

    it('reopens a plan that loses both activities at the same time', async () => {
      const otherPlanId = 'merge-locks-other-plan'
      await prisma.plannedWorkout.create({
        data: { ...(await plan()), id: otherPlanId, externalId: otherPlanId } as any
      })
      await prisma.plannedWorkout.update({
        where: { id: planId },
        data: { completed: true, completionStatus: 'COMPLETED' }
      })
      await prisma.workout.updateMany({
        where: { id: { in: [a, b] } },
        data: { plannedWorkoutId: planId }
      })
      let linking: Promise<unknown> | undefined
      await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        linking = linkHandler({
          context: { params: { id: a } },
          body: { plannedWorkoutId: otherPlanId }
        })
        linking.catch(() => {})
        await untilBlocked()
        await unlinkFromPlan(tx, { id: b, userId, duplicateOf: null }, planId)
      })
      await expect(linking).resolves.toEqual({ success: true })

      expect(await plan()).toMatchObject({ completed: false, completionStatus: 'PENDING' })
    })

    it('pairs with a plan only after the athlete lock is free', async () => {
      let pairing: Promise<unknown> | undefined
      await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        pairing = linkWorkoutToPairedPlannedWorkout(userId, a, planId)
        pairing.catch(() => {})
        await untilBlocked()
        await tx.workout.update({ where: { id: a }, data: { isDuplicate: true, duplicateOf: b } })
      })
      await pairing

      const linked = await prisma.workout.findMany({ where: { plannedWorkoutId: planId } })
      expect(linked.map(({ id }) => id)).toEqual([b])
    })
  })

  it.each(['a Garmin file is split', 'a goal is deleted'])(
    'waits for the athlete lock before %s (CW-1482)',
    async (change) => {
      await prisma.fitFile.create({
        data: { userId, workoutId: a, filename: 'a.fit', fileData: Buffer.from('fit'), hash: 'a' }
      })
      const goalId = 'merge-locks-goal'
      await prisma.goal.create({ data: { id: goalId, userId, type: 'EVENT', title: 'Race' } })
      const ingest = vi
        .spyOn(GarminService, 'ingestFitArtifactsForWorkout')
        .mockResolvedValue(undefined as any)
      let changing: Promise<unknown> | undefined
      await prisma.$transaction(async (tx) => {
        await lockUser(tx, userId)
        changing = change.includes('goal')
          ? deleteGoalHandler({ context: { params: { id: goalId } } })
          : GarminService.reingestMultisportFile(userId, a, 'a')
        changing.catch(() => {})
        await untilBlocked()
      })
      await changing
      ingest.mockRestore()
    }
  )

  it.each([
    ['opposite', [a, b], [b, a], 2],
    ['overlapping', [a, b], [c, b], 1]
  ] as const)('leaves one visible workout after two %s merges', async (_name, one, two, count) => {
    for (let round = 0; round < 5; round++) {
      await prisma.workout.updateMany({
        where: { userId },
        data: { isDuplicate: false, duplicateOf: null }
      })
      await Promise.all([merge(...one), merge(...two)])
      expect(await visible()).toHaveLength(count)
    }
  })
})
