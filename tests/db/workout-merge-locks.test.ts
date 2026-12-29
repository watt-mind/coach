import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { PrismaClient, type Prisma } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import pg from 'pg'
import { prisma } from '../../server/utils/db'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { promoteBestDuplicate } from '../../server/utils/duplicate-promotion'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { deduplicationService } from '../../server/utils/services/deduplicationService'
import { WhoopService } from '../../server/utils/services/whoopService'
import {
  linkWorkoutToPairedPlannedWorkout,
  linkWorkoutToPlannedWorkout,
  unlinkFromPlan
} from '../../server/utils/planned-workout-linking'
import { GarminService } from '../../server/utils/services/garminService'
import { lockUser } from '../../server/utils/user-lock'
import { CHOSEN_COPY } from '../../server/utils/workout-edits'
import { groupByRecording } from '../../server/utils/repeated-uploads'
import { loadWorkoutsToDeduplicate } from '../../server/utils/workouts-to-deduplicate'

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
let separateHandler: typeof handler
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
    separateHandler = (await import('../../server/api/workouts/[id]/unlink-duplicate.post'))
      .default as any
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

  describe('and a sync after the athlete chose which copy to show (CW-1544)', () => {
    const sync = async () => {
      const workouts = await loadWorkoutsToDeduplicate(prisma, userId)
      const groups = await groupByRecording(prisma, workouts, (all) =>
        deduplicationService.findDuplicateGroups(all, {
          compareAgainSince: new Date('2026-11-01T00:00:00Z'),
          leaveSettled: true
        })
      )
      for (const group of groups) await deduplicationService.mergeDuplicateGroup(group)
      return groups.length
    }
    const entered = {
      title: 'Hill repeats',
      description: null,
      rpe: 8,
      feel: 2,
      sessionRpe: 480,
      notes: 'Left knee hurt',
      notesUpdatedAt: new Date('2026-11-20T12:00:00Z')
    }
    const imported = {
      title: 'Morning Ride',
      description: 'Sent by the device',
      rpe: 3,
      feel: 4,
      sessionRpe: 180
    }
    const select = {
      title: true,
      description: true,
      rpe: true,
      feel: true,
      sessionRpe: true,
      notes: true,
      notesUpdatedAt: true
    }
    const entriesOf = (id: string) => prisma.workout.findUniqueOrThrow({ where: { id }, select })
    const enterOn = async (id: string) => {
      await prisma.workout.updateMany({ where: { userId }, data: imported })
      const manuallyEditedFields = ['title', 'description', 'rpe', 'feel']
      await prisma.workout.update({ where: { id }, data: { ...entered, manuallyEditedFields } })
    }

    it.each([
      ['a sync', sync],
      ['a merge by hand', () => merge(a, b)]
    ])('takes over what the athlete entered on the copy, by %s (CW-1301)', async (_, run) => {
      await prisma.workout.delete({ where: { id: c } })
      await enterOn(b)
      await run()
      expect(await visible()).toEqual([a])
      expect(await entriesOf(a)).toEqual(entered)

      await separateHandler({ context: { params: { id: b } } })
      expect(await entriesOf(a)).toEqual({ ...imported, notes: null, notesUpdatedAt: null })
      expect(await entriesOf(b)).toEqual(entered)
      const row = await prisma.workout.findUniqueOrThrow({ where: { id: a } })
      expect(row.manuallyEditedFields).not.toContain('title')
      expect(row.customMetrics).toEqual({})
    })

    it('takes over the entries when another copy is chosen, but not over its own (CW-1301)', async () => {
      await sync()
      await enterOn(a)
      await prisma.workout.update({
        where: { id: b },
        data: { title: 'Mine', notes: 'Own note', manuallyEditedFields: ['title'] }
      })
      await promoteHandler({ context: { params: { id: b } } })
      expect(await entriesOf(b)).toMatchObject({
        title: 'Mine',
        notes: 'Own note',
        rpe: 8,
        feel: 2
      })
    })

    const promote = (id: string) => promoteHandler({ context: { params: { id } } })
    const newer = { title: 'Easy spin', rpe: 5, notes: 'Knee fine again' }
    const edit = (id: string) =>
      prisma.workout.update({
        where: { id },
        data: { ...newer, sessionRpe: 300, notesUpdatedAt: new Date('2026-11-21T12:00:00Z') }
      })

    it('keeps its own entries when both copies were visible (CW-1301)', async () => {
      await enterOn(a)
      await prisma.workout.update({
        where: { id: b },
        data: { ...newer, manuallyEditedFields: ['title', 'rpe'] }
      })
      await merge(a, b)
      expect(await entriesOf(a)).toEqual(entered)
    })

    it.each(['deleted', 'replaced'])(
      'keeps the newest entries when a workout that was switched to is %s (CW-1301)',
      async (end) => {
        await prisma.workout.delete({ where: { id: c } })
        await enterOn(a)
        await merge(a, b)
        await promote(b)
        await promote(a)
        await edit(a)
        if (end === 'deleted') await workoutRepository.delete(a, userId)
        else await promote(b)
        expect(await entriesOf(b)).toMatchObject({ ...newer, feel: 2 })
        if (end === 'deleted') return

        // The other way round
        await prisma.workout.update({ where: { id: b }, data: { title: 'Newest' } })
        await promote(a)
        expect(await entriesOf(a)).toMatchObject({ ...newer, title: 'Newest' })
        await separateHandler({ context: { params: { id: b } } })
        expect(await entriesOf(a)).toMatchObject(newer)
        const row = await prisma.workout.findUniqueOrThrow({ where: { id: a } })
        expect(row.manuallyEditedFields).toContain('title')
      }
    )

    it('keeps the newest entries when syncs show one copy and then the other (CW-1301)', async () => {
      await prisma.workout.delete({ where: { id: c } })
      await enterOn(b)
      await sync()
      expect(await entriesOf(a)).toEqual(entered)
      await edit(a)
      await prisma.workout.update({
        where: { id: b },
        data: {
          ...{ averageHr: 130, averageWatts: 210, maxHr: 170, maxWatts: 600, tss: 70 },
          ...{ distanceMeters: 30000, elevationGain: 300, averageCadence: 88, kilojoules: 700 }
        }
      })
      await sync()
      expect(await visible()).toEqual([b])
      expect(await entriesOf(b)).toMatchObject(newer)
    })

    it('keeps the newest entries when switching between three copies (CW-1301)', async () => {
      await enterOn(a)
      await merge(a, b)
      await merge(a, c)
      await promote(b)
      await edit(b)
      await promote(c)
      await promote(a)
      expect(await entriesOf(a)).toMatchObject(newer)
    })

    it('marks an analysis that read another note as outdated after a deletion (CW-1301)', async () => {
      await prisma.workout.delete({ where: { id: c } })
      await enterOn(a)
      await merge(a, b)
      await promote(b)
      await prisma.workout.update({
        where: { id: b },
        data: {
          aiAnalysis: 'Text',
          aiAnalysisStatus: 'COMPLETED',
          aiAnalyzedAt: new Date()
        }
      })
      await promote(a)
      await prisma.workout.update({ where: { id: a }, data: { notes: 'New note' } })
      await workoutRepository.delete(a, userId)
      const row = await prisma.workout.findUniqueOrThrow({ where: { id: b } })
      expect([row.notes, row.aiAnalysisStatus]).toEqual(['New note', 'OUTDATED'])
    })

    it('gives entries back that were changed on a workout which got them (CW-1301)', async () => {
      await enterOn(b)
      await merge(a, b)
      await edit(a)
      await merge(c, a)
      expect(await entriesOf(c)).toMatchObject({ ...newer, feel: 2 })
      await separateHandler({ context: { params: { id: a } } })
      expect(await entriesOf(c)).toMatchObject({ title: imported.title, rpe: 3, notes: null })
      expect(await entriesOf(a)).toMatchObject(newer)
    })

    it('shows the entries of a copy that is hidden behind a hidden one (CW-1301)', async () => {
      await merge(a, b)
      await enterOn(c)
      const workouts = await loadWorkoutsToDeduplicate(prisma, userId)
      await deduplicationService.mergeDuplicateGroup({
        workouts: workouts.filter(({ id }) => id !== a),
        bestWorkoutId: b,
        toDelete: [c],
        keepWinnerHidden: true
      } as any)
      expect(await visible()).toEqual([a])
      expect(await entriesOf(a)).toEqual(entered)
      expect(await entriesOf(b)).toMatchObject(imported)
    })

    it('leaves a title that was changed after the merge, and one of a deleted copy (CW-1301)', async () => {
      await enterOn(b)
      await merge(a, b)
      await prisma.workout.update({ where: { id: a }, data: { title: 'Changed later' } })
      await separateHandler({ context: { params: { id: b } } })
      expect(await entriesOf(a)).toMatchObject({ title: 'Changed later', rpe: 3, notes: null })

      await merge(a, c)
      await merge(a, b)
      await workoutRepository.delete(b, userId)
      await separateHandler({ context: { params: { id: c } } })
      expect(await entriesOf(a)).toMatchObject({
        title: 'Changed later',
        rpe: 8,
        notes: entered.notes
      })
    })

    it('gives the entries of a third copy back after the visible one was deleted (CW-1301)', async () => {
      await enterOn(b)
      await merge(a, b)
      await prisma.workout.update({ where: { id: c }, data: { averageHr: 130, averageWatts: 210 } })
      await merge(a, c)
      await workoutRepository.delete(a, userId)
      expect(await visible()).toEqual([c])
      expect(await entriesOf(c)).toEqual(entered)
      await separateHandler({ context: { params: { id: b } } })
      expect(await entriesOf(c)).toEqual({ ...imported, notes: null, notesUpdatedAt: null })
    })

    const addStreams = (workoutId: string) =>
      prisma.workoutStreamV2.create({ data: { workoutId, time: [0, 1], heartrate: [100, 101] } })
    const markers = async () =>
      (
        await prisma.workout.findMany({
          where: { userId, manuallyEditedFields: { has: CHOSEN_COPY } }
        })
      ).map(({ id }) => id)

    beforeEach(async () => {
      await prisma.workout.update({ where: { id: a }, data: { averageHr: 120, averageWatts: 200 } })
    })

    it('keeps what the athlete corrected when a fuller copy arrives (CW-1301)', async () => {
      await prisma.workout.deleteMany({ where: { id: { in: [a, c] } } })
      const corrected = { type: 'VirtualRide', durationSec: 3500 }
      await prisma.workout.update({
        where: { id: b },
        data: { ...corrected, manuallyEditedFields: ['type', 'durationSec'] }
      })
      const measured = { averageHr: 120, averageWatts: 200, normalizedPower: 210 }
      const full = {
        id: a,
        userId,
        source: 'garmin',
        externalId: 'full',
        type: 'Ride',
        title: 'full',
        date: new Date('2026-11-20T08:00:00Z'),
        durationSec: 3600,
        ...measured
      }
      await prisma.workout.create({ data: full })
      await addStreams(a)

      expect(await sync()).toBe(1)
      expect(await visible()).toEqual([b])
      const row = await prisma.workout.findUniqueOrThrow({
        where: { id: b },
        include: { streamsV2: true }
      })
      expect(row).toMatchObject({ ...corrected, ...measured })
      expect(row.streamsV2).not.toBeNull()
      expect(await sync()).toBe(0)
    })

    it('leaves the totals of a longer copy out of a workout made shorter (CW-1301)', async () => {
      await prisma.workout.delete({ where: { id: c } })
      const at = { type: 'Ride', date: new Date('2026-11-20T08:00:00Z') }
      const totals = { tss: 200, trainingLoad: 200, kilojoules: 2160, calories: 2000 }
      await prisma.workout.update({
        where: { id: a },
        data: { ...at, durationSec: 10800, distanceMeters: 60000, averageHr: 140, ...totals }
      })
      await addStreams(a)
      const shorter = { durationSec: 5400, distanceMeters: 30000, tss: 81, tssEstimate: 81 }
      await prisma.workout.update({
        where: { id: b },
        data: { ...at, ...shorter, manuallyEditedFields: ['durationSec', 'distanceMeters'] }
      })

      expect(await sync()).toBe(1)
      expect(await visible()).toEqual([b])
      const row = await prisma.workout.findUniqueOrThrow({
        where: { id: b },
        include: { streamsV2: true }
      })
      expect(row).toMatchObject({ ...shorter, averageHr: 140 })
      expect([row.trainingLoad, row.kilojoules, row.calories]).toEqual([null, null, null])
      expect(row.streamsV2).not.toBeNull()
    })

    it('keeps the promoted copy, until another one is chosen', async () => {
      await addStreams(a)
      await addStreams(b)
      await sync()
      expect(await visible()).toEqual([a])

      await promoteHandler({ context: { params: { id: b } } })
      expect(await sync()).toBe(0)
      expect(await visible()).toEqual([b])
      // Also when another copy arrives that has more in it
      await prisma.workout.create({
        data: {
          id: 'merge-locks-d',
          userId,
          source: 'garmin',
          externalId: 'd',
          type: 'Ride',
          title: 'd',
          date: new Date('2026-11-20T08:00:00Z'),
          durationSec: 3600,
          averageHr: 120,
          averageWatts: 200,
          normalizedPower: 210
        }
      })
      expect(await sync()).toBe(1)
      expect(await visible()).toEqual([b])

      await promoteHandler({ context: { params: { id: c } } })
      await sync()
      expect(await visible()).toEqual([c])
      expect(await markers()).toEqual([c])
    })

    it.each([
      ['samples', { time: [0, 1], velocity: [3, 4] }],
      ['zone times', { hrZoneTimes: [60, 30] }]
    ])('never replaces %s that arrive after the groups were computed', async (_name, data) => {
      await addStreams(a)
      await merge(b, a)
      await prisma.workoutStreamV2.create({ data: { workoutId: b } })
      const [group] = deduplicationService.findDuplicateGroups(
        await loadWorkoutsToDeduplicate(prisma, userId)
      )
      expect(group!.bestWorkoutId).toBe(b)
      await prisma.workoutStreamV2.update({ where: { workoutId: b }, data })
      await deduplicationService.mergeDuplicateGroup(group!)
      expect(await prisma.workoutStreamV2.findUnique({ where: { workoutId: b } })).toMatchObject(
        data
      )
      expect(await prisma.workoutStreamV2.count()).toBe(2)
    })

    it('forgets the choice of a workout that is merged into another chosen one', async () => {
      await prisma.workout.updateMany({
        where: { id: { in: [a, b] } },
        data: { manuallyEditedFields: [CHOSEN_COPY] }
      })
      await sync()
      expect(await visible()).toEqual([a])
      expect(await markers()).toEqual([a])
    })

    it('does not hide one that was chosen after the groups were computed', async () => {
      const workouts = await loadWorkoutsToDeduplicate(prisma, userId)
      const [group] = deduplicationService.findDuplicateGroups(workouts)
      expect(group!.bestWorkoutId).toBe(a)
      await prisma.workout.create({
        data: {
          id: 'merge-locks-d',
          userId,
          source: 'garmin',
          externalId: 'd',
          type: 'Run',
          title: 'd',
          date: new Date('2026-11-22T08:00:00Z'),
          durationSec: 600
        }
      })
      await merge(b, 'merge-locks-d')
      expect(await deduplicationService.mergeDuplicateGroup(group!)).toMatchObject({
        skipped: true
      })
      await sync()
      expect(await visible()).toEqual([b])
    })

    it.each([
      ['no row', false],
      ['an empty row of an import', true]
    ])(
      'keeps the one merged into, which gets a recording in place of %s',
      async (_name, isEmpty) => {
        await addStreams(a)
        if (isEmpty) await prisma.workoutStreamV2.create({ data: { workoutId: b } })
        await merge(b, a)
        await merge(b, c)
        expect(await sync()).toBe(1)
        expect(await visible()).toEqual([b])
        expect(await prisma.workoutStreamV2.findMany({ select: { workoutId: true } })).toEqual([
          { workoutId: b }
        ])
        expect(await sync()).toBe(0)
      }
    )
  })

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

  it('keeps the copy that the athlete chose to show while the job waited (CW-1490)', async () => {
    const workouts = await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
    await merge(b, a)
    const group = { bestWorkoutId: a, toDelete: [b], workouts }
    expect(await deduplicationService.mergeDuplicateGroup(group)).toMatchObject({ skipped: true })
    expect((await visible()).sort()).toEqual([b, c])

    // The same choice as that of the job
    await merge(a, b)
    expect(await deduplicationService.mergeDuplicateGroup(group)).toMatchObject({ deletedCount: 1 })
    expect((await visible()).sort()).toEqual([a, c])
  })

  it('leaves out a group with a correction that it does not know yet (CW-1490)', async () => {
    const workouts = await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
    await prisma.workout.update({
      where: { id: a },
      data: { tss: 70, trainingLoad: 70, manuallyEditedFields: ['tss', 'trainingLoad'] }
    })
    const group = { bestWorkoutId: a, toDelete: [b], workouts }
    expect(await deduplicationService.mergeDuplicateGroup(group)).toMatchObject({ skipped: true })
  })

  it.each(['before the merge', 'while the merge waited'])(
    'does not copy a load that was corrected again %s (CW-1490)',
    async (when) => {
      const correct = (db: Pick<Prisma.TransactionClient, 'workout'>, load: number) =>
        db.workout.update({
          where: { id: b },
          data: { tss: load, trainingLoad: load, manuallyEditedFields: ['tss', 'trainingLoad'] }
        })
      const readGroup = async () => ({
        bestWorkoutId: a,
        toDelete: [b],
        workouts: await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
      })
      await correct(prisma, 80)
      const group = await readGroup()

      if (when === 'before the merge') {
        await correct(prisma, 90)
        await deduplicationService.mergeDuplicateGroup(group)
      } else {
        let merging: Promise<unknown> | undefined
        await prisma.$transaction(async (tx) => {
          await lockUser(tx, userId)
          merging = deduplicationService.mergeDuplicateGroup(group)
          await untilBlocked()
          await correct(tx, 90)
        })
        await merging
      }
      expect((await visible()).sort()).toEqual([a, b, c])

      // The next run knows the new value
      await deduplicationService.mergeDuplicateGroup(await readGroup())
      expect(await prisma.workout.findUnique({ where: { id: a } })).toMatchObject({ tss: 90 })
      expect((await visible()).sort()).toEqual([a, c])
    }
  )

  it.each([
    ['the winner', a, 155, 155],
    ['the copy', b, 140, 140]
  ])('merges the heart rate that was imported for %s while it waited', async (...args) => {
    const [, id, averageHr, expected] = args
    await prisma.workout.update({ where: { id: b }, data: { averageHr: 135 } })
    const workouts = await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
    const group = { bestWorkoutId: a, toDelete: [b], workouts }
    let merging: Promise<unknown> | undefined
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      merging = deduplicationService.mergeDuplicateGroup(group)
      await untilBlocked()
      await tx.workout.update({ where: { id }, data: { averageHr } })
    })
    expect(await merging).toMatchObject({ deletedCount: 1 })
    expect(await prisma.workout.findUnique({ where: { id: a } })).toMatchObject({
      averageHr: expected
    })
    expect((await visible()).sort()).toEqual([a, c])
  })

  it('leaves out a group when another duration was imported while it waited', async () => {
    const workouts = await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
    await prisma.workout.update({ where: { id: b }, data: { durationSec: 900 } })
    const group = { bestWorkoutId: a, toDelete: [b], workouts }
    expect(await deduplicationService.mergeDuplicateGroup(group)).toMatchObject({ skipped: true })
    expect((await visible()).sort()).toEqual([a, b, c])
  })

  it('keeps a tag that was added while an import waited', async () => {
    const activity = {
      id: 'a',
      type: 'Ride',
      name: 'a',
      start_date: '2026-11-20T08:00:00Z',
      moving_time: 3600,
      stream_types: [],
      tags: ['race']
    }
    await prisma.integration.create({
      data: { userId, provider: 'intervals', accessToken: 'x', ingestWorkouts: true }
    })
    let importing: Promise<unknown> | undefined
    await prisma.$transaction(async (tx) => {
      await lockUser(tx, userId)
      importing = IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', { activity })
      await untilBlocked()
      await tx.workout.update({ where: { id: a }, data: { tags: ['local:new'] } })
    })
    await importing
    const { tags } = await prisma.workout.findUniqueOrThrow({ where: { id: a } })
    expect([...tags].sort()).toEqual(['icu:race', 'local:new'])
  })

  it('deletes a workout with copies on a single connection (CW-1490)', async () => {
    await merge(a, b)
    const pool = new pg.Pool({
      connectionString: process.env.DATABASE_URL,
      max: 1,
      connectionTimeoutMillis: 2000
    })
    const usual = globalThis.prismaGlobalV2
    const single = new PrismaClient({ adapter: new PrismaPg(pool) })
    globalThis.prismaGlobalV2 = single
    // A read that gets no connection is only logged
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await workoutRepository.delete(a, userId)
      expect(log).not.toHaveBeenCalled()
    } finally {
      log.mockRestore()
      globalThis.prismaGlobalV2 = usual
      await single.$disconnect()
      await pool.end()
    }
    expect((await visible()).sort()).toEqual([b, c])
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

    it.each(['before the merge', 'while the merge waited'])(
      'keeps a link by hand that was saved %s (CW-1490)',
      async (when) => {
        const otherPlanId = 'merge-locks-other-plan'
        await prisma.plannedWorkout.create({
          data: { ...(await plan()), id: otherPlanId, externalId: otherPlanId } as any
        })
        const link = async (tx: Prisma.TransactionClient, id: string, plannedWorkoutId: string) =>
          linkWorkoutToPlannedWorkout(
            tx,
            await tx.workout.findUniqueOrThrow({ where: { id } }),
            plannedWorkoutId
          )
        await prisma.$transaction((tx) => link(tx, b, planId))
        const workouts = await prisma.workout.findMany({ where: { id: { in: [a, b] } } })
        const group = { bestWorkoutId: a, toDelete: [b], workouts }

        if (when === 'before the merge') {
          await prisma.$transaction((tx) => link(tx, a, otherPlanId))
          expect(await deduplicationService.mergeDuplicateGroup(group)).toMatchObject({
            deletedCount: 1
          })
          expect(await plan()).toMatchObject({ completed: false })
        } else {
          let merging: Promise<unknown> | undefined
          await prisma.$transaction(async (tx) => {
            await lockUser(tx, userId)
            merging = deduplicationService.mergeDuplicateGroup(group)
            await untilBlocked()
            await link(tx, a, otherPlanId)
          })
          expect(await merging).toMatchObject({ skipped: true })
          expect(await plan()).toMatchObject({ completed: true })
        }
        expect(await prisma.workout.findUnique({ where: { id: a } })).toMatchObject({
          plannedWorkoutId: otherPlanId,
          manuallyEditedFields: ['plannedWorkoutId']
        })
      }
    )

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

describe('separating a workout that was promoted after a merge (CW-1535)', () => {
  const [a, b] = ['a', 'b'].map((name) => `merge-locks-${name}`) as [string, string]
  const [p, q] = ['p', 'q'].map((name) => `merge-locks-plan-${name}`) as [string, string]
  const event = (id: string) => ({ context: { params: { id } }, body: {} })
  const plans = async () =>
    Object.fromEntries(
      (await prisma.plannedWorkout.findMany({ where: { userId } })).map((plan) => [
        plan.id,
        plan.completionStatus
      ])
    )
  const linkOf = async (id: string) =>
    (await prisma.workout.findUniqueOrThrow({ where: { id } })).plannedWorkoutId

  beforeAll(async () => {
    handler = (await import('../../server/api/workouts/merge.post')).default as any
    promoteHandler = (await import('../../server/api/workouts/[id]/promote.post')).default as any
    separateHandler = (await import('../../server/api/workouts/[id]/unlink-duplicate.post'))
      .default as any
  }, 30_000)
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'merge-locks@example.test' } })
    for (const [plan, workout] of [
      [p, a],
      [q, b]
    ] as const) {
      await prisma.plannedWorkout.create({
        data: {
          id: plan,
          userId,
          externalId: plan,
          date: new Date('2026-11-20T00:00:00Z'),
          title: plan,
          type: 'Ride',
          completed: true,
          completionStatus: 'COMPLETED'
        }
      })
      await prisma.workout.create({
        data: {
          id: workout,
          userId,
          source: 'intervals',
          externalId: workout,
          type: 'Ride',
          title: workout,
          date: new Date('2026-11-20T08:00:00Z'),
          durationSec: 3600,
          plannedWorkoutId: plan,
          manuallyEditedFields: ['plannedWorkoutId']
        }
      })
    }
  })
  afterAll(clear)

  it('gives each recording its own planned workout back', async () => {
    await merge(a, b)
    await promoteHandler(event(b))
    expect(await linkOf(b)).toBe(p)
    expect(await plans()).toEqual({ [p]: 'COMPLETED', [q]: 'PENDING' })

    await separateHandler(event(a))

    expect([await linkOf(a), await linkOf(b)]).toEqual([p, q])
    expect(await plans()).toEqual({ [p]: 'COMPLETED', [q]: 'COMPLETED' })
  })

  const [c, r] = ['c', 'r'].map((name) => `merge-locks-${name}`) as [string, string]
  /** A third recording with a plan chosen by hand, which b then takes over as well. */
  const takeOverThird = async () => {
    const [plan, workout] = await Promise.all([
      prisma.plannedWorkout.findUniqueOrThrow({ where: { id: q } }),
      prisma.workout.findUniqueOrThrow({ where: { id: b } })
    ])
    const { lastSyncedAt: _, ...rest } = plan as any
    await prisma.plannedWorkout.create({
      data: { ...withoutNulls(rest), id: r, externalId: r, title: r }
    })
    await prisma.workout.create({
      data: { ...withoutNulls(workout), id: c, externalId: c, title: c, plannedWorkoutId: r } as any
    })
    await merge(a, b)
    await promoteHandler(event(b))
    await merge(c, b)
    await promoteHandler(event(b))
    expect(await linkOf(b)).toBe(r)
  }
  const withoutNulls = (row: object) =>
    Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null)) as any

  it.each([
    ['the last one first', [c, a]],
    ['the first one first', [a, c]]
  ])('gives the own plan back after two take-overs, %s', async (_, order) => {
    await takeOverThird()
    for (const id of order) await separateHandler(event(id))

    expect([await linkOf(a), await linkOf(b), await linkOf(c)]).toEqual([p, q, r])
  })

  it('leaves no manual mark when the own plan was deleted', async () => {
    await merge(a, b)
    await promoteHandler(event(b))
    await prisma.plannedWorkout.delete({ where: { id: q } })
    await separateHandler(event(a))

    const row = await prisma.workout.findUniqueOrThrow({ where: { id: b } })
    expect(row.plannedWorkoutId).toBeNull()
    expect(row.manuallyEditedFields).not.toContain('plannedWorkoutId')
  })

  it('leaves the own plan with the recording that took it since', async () => {
    await merge(a, b)
    await promoteHandler(event(b))
    const workout = await prisma.workout.findUniqueOrThrow({ where: { id: a } })
    await prisma.workout.create({
      data: {
        ...withoutNulls(workout),
        id: c,
        externalId: c,
        isDuplicate: false,
        duplicateOf: null,
        plannedWorkoutId: q
      } as any
    })
    await separateHandler(event(a))
    expect(await linkOf(b)).toBeNull()

    // Legs of a triathlon share their plan
    await prisma.workout.updateMany({ where: { id: c }, data: { type: 'Run' } })
    await prisma.workout.update({
      where: { id: b },
      data: { plannedWorkoutId: q, separatedFromIds: [] }
    })
    await prisma.plannedWorkout.update({ where: { id: q }, data: { type: 'Triathlon' } })
    await merge(a, b)
    await prisma.workout.update({
      where: { id: b },
      data: { manuallyEditedFields: [], separatedFromIds: [] }
    })
    await promoteHandler(event(b))
    expect(await linkOf(b)).toBe(p)
    await separateHandler(event(a))
    expect(await linkOf(b)).toBe(q)
  })

  describe('after the visible recording was deleted (CW-1538)', () => {
    const [d, e, f] = ['d', 'e', 'f'].map((name) => `merge-locks-${name}`) as [
      string,
      string,
      string
    ]
    const create = (id: string, tss: number, data: object = {}) =>
      prisma.workout.create({
        data: {
          id,
          userId,
          source: 'intervals',
          externalId: id,
          type: 'Ride',
          title: id,
          date: new Date('2026-11-20T08:00:00Z'),
          durationSec: 3600,
          tss,
          trainingLoad: tss,
          ...data
        }
      })
    const loads = async (...ids: string[]) =>
      Promise.all(
        ids.map(async (id) => (await prisma.workout.findUniqueOrThrow({ where: { id } })).tss)
      )
    /** d got the corrected load and the plan of e, and f is the best of the copies. */
    const mergeThree = async () => {
      await prisma.workout.deleteMany({ where: { userId } })
      await create(d, 50)
      await create(e, 80, {
        plannedWorkoutId: p,
        manuallyEditedFields: ['tss', 'trainingLoad', 'plannedWorkoutId']
      })
      await create(f, 40, { averageWatts: 200, averageHr: 140, distanceMeters: 30000 })
      await merge(d, e)
      await merge(d, f)
    }

    it('separates the load and the plan from the copy that took its place', async () => {
      await mergeThree()
      await workoutRepository.delete(d, userId)
      expect(await visible()).toEqual([f])
      expect([await loads(f), await linkOf(f)]).toEqual([[80], p])

      await separateHandler(event(e))

      expect(await loads(e, f)).toEqual([80, 40])
      expect([await linkOf(e), await linkOf(f)]).toEqual([p, null])
    })

    it.each([
      ['the first', [e, f]],
      ['the last', [f, e]]
    ])('adds up when %s copy is separated first', async (_, order) => {
      await mergeThree()
      const [first, second] = order as [string, string]
      await separateHandler(event(first))
      await workoutRepository.delete(d, userId)
      expect((await visible()).sort()).toEqual([e, f])
      expect(await loads(e, f)).toEqual([80, 40])
      expect([await linkOf(first), await linkOf(second)].sort()).toEqual([p, null].sort())
    })

    it.each([
      ['deleted while it was hidden', false],
      ['the visible one and is deleted', true]
    ])('keeps a load once when its owner was %s', async (_, isOwnerVisible) => {
      await mergeThree()
      if (isOwnerVisible) {
        // Its own correction, that f takes over
        await prisma.workout.update({
          where: { id: d },
          data: { tss: 90, trainingLoad: 90, customMetrics: {} }
        })
        await workoutRepository.delete(e, userId)
        await workoutRepository.delete(d, userId)
      } else {
        await workoutRepository.delete(e, userId)
        await separateHandler(event(f))
        expect(await loads(d, f)).toEqual([80, 40])
        await merge(d, f)
        await workoutRepository.delete(d, userId)
      }
      const [load] = await loads(f)
      await create(a, 30)
      await merge(a, f)
      expect(await loads(a)).toEqual([load])

      await separateHandler(event(f))

      expect(await loads(a, f)).toEqual([30, load])
    })
  })

  describe('when another activity completed the plan of a hidden copy (CW-1538)', () => {
    const setUp = async (type = 'Ride') => {
      await merge(a, b)
      expect(await plans()).toEqual({ [p]: 'COMPLETED', [q]: 'PENDING' })
      const hidden = await prisma.workout.findUniqueOrThrow({ where: { id: b } })
      await prisma.workout.create({
        data: {
          ...withoutNulls(hidden),
          id: c,
          externalId: c,
          isDuplicate: false,
          duplicateOf: null,
          type
        } as any
      })
      await prisma.plannedWorkout.update({
        where: { id: q },
        data: {
          completed: true,
          completionStatus: 'COMPLETED',
          type: type === 'Ride' ? 'Ride' : 'Triathlon'
        }
      })
      await prisma.planAdherence.create({
        data: { workoutId: b, plannedWorkoutId: q, overallScore: 90, summary: '' } as any
      })
    }

    it.each([
      ['is separated', () => separateHandler(event(b)), null],
      ['takes the place of a deleted one', () => workoutRepository.delete(a, userId), p],
      ['is shown instead', () => promoteHandler(event(b)), p],
      ['is merged as the primary', () => merge(b, a), p]
    ])('leaves it there when the copy %s', async (_, show, expected) => {
      await setUp()
      await show()

      const row = await prisma.workout.findUniqueOrThrow({ where: { id: b } })
      expect(row).toMatchObject({ isDuplicate: false, plannedWorkoutId: expected })
      expect(row.manuallyEditedFields.includes('plannedWorkoutId')).toBe(expected !== null)
      expect(await linkOf(c)).toBe(q)
      expect(await plans()).toMatchObject({ [q]: 'COMPLETED' })
      expect(await prisma.planAdherence.count({ where: { workoutId: b } })).toBe(0)
    })

    it('shares it between the legs of a triathlon', async () => {
      await setUp('Run')
      await separateHandler(event(b))
      expect([await linkOf(b), await linkOf(c)]).toEqual([q, q])
    })
  })
})
