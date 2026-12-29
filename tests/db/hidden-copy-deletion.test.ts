import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { deduplicationService } from '../../server/utils/services/deduplicationService'
import { IntervalsService } from '../../server/utils/services/intervalsService'

const recalculate = vi.hoisted(() => vi.fn())
vi.mock('../../server/utils/calculate-workout-stress', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  recalculateStressAfterDate: recalculate
}))

const userId = 'hidden-copy-deletion-user'

const add = (id: string, duplicateOf: string | null, extra: object = {}) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      source: 'intervals',
      externalId: id,
      type: 'Ride',
      title: 'Ride',
      date: new Date('2026-11-20T08:00:00Z'),
      durationSec: 1200,
      isDuplicate: duplicateOf !== null,
      duplicateOf,
      ...extra
    }
  })
const links = async () =>
  Object.fromEntries(
    (await prisma.workout.findMany({ where: { userId } })).map((w) => [
      w.id,
      w.isDuplicate ? w.duplicateOf : 'visible'
    ])
  )

const time = [0, 1, 2, 3, 4, 5, 6]
const record = (workoutId: string, watts: number) =>
  prisma.workoutStreamV2.create({ data: { workoutId, time, watts: time.map(() => watts) } })
const recordings = async () =>
  Object.fromEntries(
    (await prisma.workoutStreamV2.findMany({ where: { workout: { userId } } })).map((s) => [
      s.workoutId,
      s.watts[0]
    ])
  )
const addSets = (workoutId: string) =>
  prisma.workoutExercise.create({
    data: {
      workoutId,
      exerciseId: `${userId}-squat`,
      sets: { create: { reps: 5, weight: 100 } }
    }
  })

describe('deleting an activity with copies (CW-1397)', () => {
  const clear = () => prisma.user.deleteMany({ where: { id: userId } })
  beforeEach(async () => {
    recalculate.mockClear()
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'hidden-copy@example.test' } })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('links the copies of a hidden one to the visible one', async () => {
    await add('visible-one', null)
    await add('hidden', 'visible-one')
    await add('copy', 'hidden')

    await IntervalsService.deleteActivity(userId, 'hidden')
    expect(await links()).toEqual({ 'visible-one': 'visible', copy: 'visible-one' })
    expect(recalculate).not.toHaveBeenCalled()

    // So the activity stays when the visible one goes too
    await IntervalsService.deleteActivity(userId, 'visible-one')
    expect(await links()).toEqual({ copy: 'visible' })
  })

  it('shows a copy when no visible workout stands for the deleted one', async () => {
    await add('hidden', null, { isDuplicate: true })
    await add('copy', 'hidden')
    await IntervalsService.deleteActivity(userId, 'hidden')
    expect(await links()).toEqual({ copy: 'visible' })
    expect(recalculate).toHaveBeenCalledTimes(1)
  })

  it('shows the other one of two that point at each other', async () => {
    await add('a', null, { isDuplicate: true })
    await add('b', 'a')
    await prisma.workout.update({ where: { id: 'a' }, data: { duplicateOf: 'b' } })
    await IntervalsService.deleteActivity(userId, 'a')
    expect(await links()).toEqual({ b: 'visible' })
  })

  it('gives the recording and the sets back that a merge took from the copy (CW-1482)', async () => {
    await prisma.exercise.upsert({
      where: { id: `${userId}-squat` },
      create: { id: `${userId}-squat`, title: `${userId} squat`, type: 'weight_reps' },
      update: {}
    })
    await add('a', null, { averageWatts: 200, averageHr: 140 })
    await add('b', null)
    await record('b', 210)
    await prisma.workoutStream.create({ data: { workoutId: 'b', time, watts: time } })
    await addSets('b')
    const workouts = await prisma.workout.findMany({
      where: { userId },
      include: { exercises: true }
    })
    await deduplicationService.mergeDuplicateGroup({
      workouts,
      bestWorkoutId: 'a',
      toDelete: ['b']
    })
    expect(await recordings()).toEqual({ a: 210 })

    await IntervalsService.deleteActivity(userId, 'a')
    expect(await links()).toEqual({ b: 'visible' })
    expect(await recordings()).toEqual({ b: 210 })
    expect(await prisma.workoutStream.count({ where: { workoutId: 'b' } })).toBe(1)
    expect(await prisma.workoutSet.count({ where: { workoutExercise: { workoutId: 'b' } } })).toBe(
      1
    )
  })

  it('leaves a recording to the copy that has none, also of a hidden one', async () => {
    await add('visible-one', null)
    await add('hidden', 'visible-one')
    await add('other', 'visible-one')
    await record('hidden', 210)
    await record('visible-one', 190)

    await IntervalsService.deleteActivity(userId, 'hidden')
    expect(await recordings()).toEqual({ 'visible-one': 190, other: 210 })

    // Each copy has its own now, so this one goes with its workout
    await IntervalsService.deleteActivity(userId, 'visible-one')
    expect(await recordings()).toEqual({ other: 210 })
  })

  it.each([
    ['its first recording', false, 'OUTDATED', 0],
    ['nothing, as it has its own', true, 'COMPLETED', 1]
  ])('the visible one gets %s from a hidden one (CW-1490)', async (_name, own, status, count) => {
    const analysis = { aiAnalysisStatus: 'COMPLETED', aiAnalysis: 'No power.', overallScore: 7 }
    await add('visible-one', null, analysis)
    await add('hidden', 'visible-one')
    await record('hidden', 210)
    if (own) await record('visible-one', 190)
    const plan = await prisma.plannedWorkout.create({
      data: { userId, externalId: 'plan', date: new Date('2026-11-20'), title: 'Ride' }
    })
    await prisma.planAdherence.create({
      data: {
        workoutId: 'visible-one',
        plannedWorkoutId: plan.id,
        overallScore: 50,
        analysisStatus: 'COMPLETED'
      }
    })

    await IntervalsService.deleteActivity(userId, 'hidden')
    expect(await recordings()).toEqual({ 'visible-one': own ? 190 : 210 })
    expect(await prisma.workout.findUniqueOrThrow({ where: { id: 'visible-one' } })).toMatchObject({
      aiAnalysisStatus: status,
      overallScore: own ? 7 : null
    })
    expect(await prisma.planAdherence.count({ where: { workoutId: 'visible-one' } })).toBe(count)
  })

  it.each([0, 52])(
    'keeps the athlete’s corrections, including a load of %i, on the surviving recording',
    async (tss) => {
      const edits = { title: 'Race day', distanceMeters: 4800, tss, trainingLoad: tss }
      await add('visible', null, { ...edits, manuallyEditedFields: Object.keys(edits) })
      await add('file', 'visible', {
        source: 'fit_file',
        description: 'From watch',
        distanceMeters: 5000,
        averageSpeed: 5000 / 1200,
        tss: 24,
        manuallyEditedFields: ['description']
      })

      await IntervalsService.deleteActivity(userId, 'visible')
      const file = await prisma.workout.findUniqueOrThrow({ where: { id: 'file' } })
      expect(file).toMatchObject({
        ...edits,
        description: 'From watch',
        averageSpeed: 4,
        isDuplicate: false,
        manuallyEditedFields: expect.arrayContaining(['description', ...Object.keys(edits)])
      })
    }
  )

  it('keeps the duration and effort together and invalidates the earlier analysis', async () => {
    await add('visible', null, {
      durationSec: 1800,
      rpe: 4,
      manuallyEditedFields: ['durationSec', 'rpe']
    })
    await add('file', 'visible', { aiAnalysisStatus: 'COMPLETED', overallScore: 7 })
    await IntervalsService.deleteActivity(userId, 'visible')
    expect(await prisma.workout.findUniqueOrThrow({ where: { id: 'file' } })).toMatchObject({
      durationSec: 1800,
      rpe: 4,
      sessionRpe: 120,
      aiAnalysisStatus: 'OUTDATED',
      overallScore: null
    })
  })

  it('keeps a correction made on the surviving copy itself', async () => {
    const manuallyEditedFields = ['title', 'tss', 'trainingLoad']
    await add('visible', null, { title: 'Road', tss: 37, trainingLoad: 37, manuallyEditedFields })
    const edits = { title: 'Gravel', tss: 0, trainingLoad: 0, manuallyEditedFields }
    await add('file', 'visible', edits)
    await IntervalsService.deleteActivity(userId, 'visible')
    expect(await prisma.workout.findUniqueOrThrow({ where: { id: 'file' } })).toMatchObject(edits)
  })

  it('shows the best copy of a visible one and links the others to it', async () => {
    await add('visible-one', null)
    await add('good', 'visible-one', {
      averageHr: 140,
      averageWatts: 200,
      date: new Date('2026-11-20T07:59:00Z')
    })
    await add('other', 'visible-one')

    await IntervalsService.deleteActivity(userId, 'visible-one')
    expect(await links()).toEqual({ good: 'visible', other: 'good' })
    expect(recalculate).toHaveBeenCalledWith(userId, new Date('2026-11-20T07:59:00Z'))
  })
})
