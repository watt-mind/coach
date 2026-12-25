import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { repairAccount, restoreRun } from '../../cli/backfill/hidden-duplicates'
import { readUndoFile, UndoFile } from '../../cli/backfill/hidden-duplicates-undo'
import { prisma } from '../../server/utils/db'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'

const userId = 'hidden-duplicates-user'
const folder = mkdtempSync(join(tmpdir(), 'undo-'))
let run = 0

const addWorkout = (id: string, source: string, time: string, extra: object = {}) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      source,
      externalId: id,
      type: 'Ride',
      title: 'Ride',
      date: new Date(`2026-11-20T${time}:00Z`),
      durationSec: 1200,
      ...extra
    }
  })

/** Everything the repair may touch, to compare before and after. */
const snapshot = async () => ({
  workouts: await prisma.workout.findMany({
    where: { userId },
    select: {
      id: true,
      isDuplicate: true,
      duplicateOf: true,
      plannedWorkoutId: true,
      autoLinkDisabledAt: true,
      aiAnalysisStatus: true,
      tss: true,
      tssEstimate: true,
      averageHr: true,
      completenessScore: true
    },
    orderBy: { id: 'asc' }
  }),
  streams: await prisma.workoutStreamV2.findMany({
    where: { workout: { userId } },
    select: { id: true, workoutId: true },
    orderBy: { id: 'asc' }
  }),
  records: await prisma.personalBest.findMany({
    where: { userId },
    select: { type: true, value: true, workoutId: true },
    orderBy: { type: 'asc' }
  }),
  planned: await prisma.plannedWorkout.findMany({
    where: { userId },
    select: { id: true, completed: true, completionStatus: true },
    orderBy: { id: 'asc' }
  })
})

const repair = async () => {
  const undoFile = new UndoFile(join(folder, `${++run}.jsonl`), false)
  const result = await repairAccount(prisma as any, userId, true, undoFile)
  return { result, undo: readUndoFile(undoFile.path), path: undoFile.path }
}

describe('undo of the hidden workout repair (CW-1180)', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.user.create({ data: { id: userId, email: 'hidden@example.test' } })
    await prisma.plannedWorkout.create({
      data: {
        id: 'plan',
        userId,
        externalId: 'plan',
        date: new Date('2026-11-20T00:00:00Z'),
        title: 'Ride',
        type: 'Ride',
        durationSec: 1200
      }
    })
    // Two copies that point at each other, and two recordings of which one was hidden
    await addWorkout('cycle-a', 'garmin', '08:00', {
      durationSec: 3000,
      averageHr: 140,
      averageWatts: 200,
      normalizedPower: 210,
      tss: 50,
      tssEstimate: 50
    })
    await addWorkout('cycle-b', 'strava', '08:00', { durationSec: 3000, tss: 80 })
    await addWorkout('first', 'garmin', '10:00', { averageHr: 140 })
    await addWorkout('second', 'garmin', '10:25', { averageHr: 140 })
    await addWorkout('second-copy', 'strava', '10:25')
    const hide = (id: string, duplicateOf: string) =>
      prisma.workout.update({ where: { id }, data: { isDuplicate: true, duplicateOf } })
    await hide('cycle-a', 'cycle-b')
    await hide('cycle-b', 'cycle-a')
    await hide('second', 'first')
    await hide('second-copy', 'first')
    const time = Array.from({ length: 7 }, (_, i) => i)
    await workoutStreamRepository.upsert('cycle-b', { time, watts: time.map(() => 200) } as any)
    await prisma.personalBest.deleteMany({ where: { userId } })
    await prisma.personalBest.create({
      data: {
        userId,
        type: 'POWER_1M',
        category: 'POWER',
        value: 300,
        unit: 'W',
        workoutId: 'cycle-b',
        date: new Date('2026-11-20T08:00:00Z')
      }
    })
  })

  afterAll(async () => {
    vi.restoreAllMocks()
    rmSync(folder, { recursive: true })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })

  it('restores exactly what the repair changed', async () => {
    const before = await snapshot()
    const { result, undo, path } = await repair()
    expect(result).toMatchObject({ failed: 0, skipped: 0, remaining: 0 })
    expect(statSync(path).mode & 0o777).toBe(0o600)

    const repaired = await snapshot()
    expect(repaired.workouts.filter((w) => !w.isDuplicate).map((w) => w.id)).toEqual([
      'cycle-a',
      'first',
      'second'
    ])
    expect(repaired.workouts[0]).toMatchObject({ id: 'cycle-a', tss: 80 })
    expect(repaired.streams[0]!.workoutId).toBe('cycle-a')
    expect(repaired.records[0]!.workoutId).toBe('cycle-a')
    expect(repaired.planned[0]!.completed).toBe(true)

    // Without --apply nothing is written
    expect(await restoreRun(prisma as any, undo.steps, false)).toBe(true)
    expect(await snapshot()).toEqual(repaired)

    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(true)
    expect(await snapshot()).toEqual(before)
    // A second time there is nothing left to do
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(true)
    expect(await snapshot()).toEqual(before)
  })

  it('leaves workouts alone whose links changed after the repair', async () => {
    const { undo } = await repair()
    await prisma.workout.update({
      where: { id: 'second' },
      data: { isDuplicate: true, duplicateOf: 'first' }
    })
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(false)
    const { workouts } = await snapshot()
    const linkOf = (id: string) => workouts.find((w) => w.id === id)!.duplicateOf
    expect(linkOf('second')).toBe('first')
    expect(linkOf('second-copy')).toBe('second')
    expect(linkOf('cycle-a')).toBe('cycle-b')
  })

  it('restores the links and keeps what a sync or the athlete changed since', async () => {
    const { undo } = await repair()
    // A sync loads the stream of the copy again
    const time = [0, 1, 2, 3, 4, 5, 6]
    await workoutStreamRepository.upsert('cycle-b', { time, watts: time.map(() => 210) } as any)
    // The athlete picks another planned workout and corrects a value
    await prisma.plannedWorkout.create({
      data: {
        id: 'other-plan',
        userId,
        externalId: 'other-plan',
        date: new Date('2026-11-20T00:00:00Z'),
        title: 'Other',
        type: 'Ride',
        durationSec: 1200,
        completed: true,
        completionStatus: 'COMPLETED'
      }
    })
    await prisma.workout.update({
      where: { id: 'cycle-a' },
      data: { plannedWorkoutId: 'other-plan', tss: 65 }
    })
    await prisma.personalBest.updateMany({ where: { userId }, data: { value: 320 } })

    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(true)
    const { workouts, streams, records, planned } = await snapshot()
    expect(workouts.find((w) => w.id === 'cycle-a')).toMatchObject({
      duplicateOf: 'cycle-b',
      plannedWorkoutId: 'other-plan',
      tss: 65
    })
    expect(streams.map((row) => row.workoutId).sort()).toEqual(['cycle-a', 'cycle-b'])
    expect(records[0]!.value).toBe(320)
    expect(planned.find((plan) => plan.id === 'other-plan')!.completed).toBe(true)
  })

  it('does not hide a workout that a new copy was linked to', async () => {
    const { undo } = await repair()
    await addWorkout('new-copy', 'intervals', '08:00', {
      isDuplicate: true,
      duplicateOf: 'cycle-a'
    })
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(false)
    const { workouts } = await snapshot()
    expect(workouts.find((w) => w.id === 'cycle-a')!.isDuplicate).toBe(false)
    expect(workouts.find((w) => w.id === 'second')!.duplicateOf).toBe('first')
  })

  it('restores the record of a whole activity that was hidden for its parts', async () => {
    const part = { rawJson: { parentSummaryId: 'whole' } }
    await addWorkout('whole', 'garmin', '14:00', { type: 'Multisport', durationSec: 3600 })
    const parts = [
      ['swim', '14:00', 'Swim'],
      ['bike', '14:20', 'Ride'],
      ['run', '14:40', 'Run']
    ] as const
    for (const [id, time, type] of parts) {
      await addWorkout(id, 'garmin', time, { type, title: type, ...part })
      await addWorkout(`${id}-copy`, 'strava', time, {
        type,
        title: type,
        isDuplicate: true,
        duplicateOf: id
      })
      await prisma.workout.update({
        where: { id },
        data: { isDuplicate: true, duplicateOf: `${id}-copy` }
      })
    }
    await prisma.personalBest.create({
      data: {
        userId,
        type: 'POWER_5M',
        category: 'POWER',
        value: 280,
        unit: 'W',
        workoutId: 'whole',
        date: new Date('2026-11-20T14:00:00Z')
      }
    })
    const before = await snapshot()
    const { result, undo } = await repair()
    expect(result!.hidden).toBe(1)
    expect((await snapshot()).records.some((record) => record.type === 'POWER_5M')).toBe(false)
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(true)
    expect(await snapshot()).toEqual(before)
  })

  it('moves a stream back after the workout was opened', async () => {
    const before = await snapshot()
    const { undo } = await repair()
    await workoutStreamRepository.updateMetadata('cycle-a', { hrZoneTimes: [1] })
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(true)
    expect(await snapshot()).toEqual(before)
  })

  it('leaves workouts alone that were deleted since', async () => {
    const { undo } = await repair()
    await prisma.workout.deleteMany({ where: { userId } })
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(false)
  })

  it('leaves a stream that a sync loaded again where it is', async () => {
    const { undo } = await repair()
    const time = [0, 1, 2, 3, 4, 5, 6]
    await workoutStreamRepository.upsert('cycle-a', { time, watts: time.map(() => 999) } as any)
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(true)
    expect((await snapshot()).streams.map((row) => row.workoutId)).toEqual(['cycle-a'])
  })

  it('does not hide an activity whose visible workout was merged since', async () => {
    const { undo } = await repair()
    // Both are part of the run, in different steps
    await prisma.workout.update({
      where: { id: 'second' },
      data: { isDuplicate: true, duplicateOf: 'cycle-a' }
    })
    expect(await restoreRun(prisma as any, undo.steps, false)).toBe(false)
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(false)
    const { workouts } = await snapshot()
    expect(workouts.find((w) => w.id === 'cycle-a')!.isDuplicate).toBe(false)
  })

  it('opens a plan again that a hidden copy was linked to', async () => {
    await prisma.workout.update({ where: { id: 'cycle-b' }, data: { plannedWorkoutId: 'plan' } })
    const before = await snapshot()
    const { undo } = await repair()
    expect((await snapshot()).planned[0]!.completed).toBe(true)
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(true)
    expect(await snapshot()).toEqual(before)
  })

  it('stops the run when the state after a step cannot be read', async () => {
    const undoFile = new UndoFile(join(folder, 'blip.jsonl'), false, [1])
    let isDown = false
    let reads = 0
    const flaky = (failures: number) =>
      prisma.$extends({
        query: {
          workoutExercise: {
            async findMany({ args, query }) {
              if (isDown && reads++ < failures) throw new Error('connection lost')
              return query(args)
            }
          }
        }
      }) as any
    const record = (client: any) =>
      undoFile.record(client, userId, ['first'], [], async () => {
        isDown = true
        return 'done'
      })
    expect(await record(flaky(1))).toBe('done')
    isDown = false
    reads = 0
    await expect(record(flaky(5))).rejects.toThrow('could not be read')
    const { steps } = readUndoFile(undoFile.path)
    expect(steps.map((step) => Boolean(step.after))).toEqual([true, false])
  })

  it('restores the links after an interrupted run and with a deleted plan', async () => {
    await prisma.workout.update({ where: { id: 'cycle-b' }, data: { plannedWorkoutId: 'plan' } })
    const { undo } = await repair()
    await prisma.workout.updateMany({ where: { userId }, data: { plannedWorkoutId: null } })
    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    // The run stopped before it saved the state after its last step
    delete undo.steps.at(-1)!.after
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(false)
    expect(await restoreRun(prisma as any, undo.steps, true)).toBe(false)
    const { workouts } = await snapshot()
    expect(workouts.filter((w) => !w.isDuplicate).map((w) => w.id)).toEqual(['first'])
    expect(workouts.every((w) => w.aiAnalysisStatus !== 'SKIPPED_RESTORED')).toBe(true)
  })

  it('writes nothing without an undo file, and never over an existing one', async () => {
    const before = await snapshot()
    await expect(repairAccount(prisma as any, userId, true)).rejects.toThrow('undo file')
    expect(await snapshot()).toEqual(before)
    const { path } = await repair()
    expect(() => new UndoFile(path, false)).toThrow()
  })
})
