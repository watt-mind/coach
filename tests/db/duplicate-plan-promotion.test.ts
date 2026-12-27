import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
import { linkWorkoutToPlannedWorkout } from '../../server/utils/planned-workout-linking'
import { deduplicationService } from '../../server/utils/services/deduplicationService'

const userId = 'plan-promotion-user'

const addPlan = (id: string, completionStatus: string) =>
  prisma.plannedWorkout.create({
    data: {
      id,
      userId,
      externalId: id,
      date: new Date('2026-11-20T00:00:00Z'),
      title: id,
      type: 'Ride',
      durationSec: 1200,
      completed: completionStatus === 'COMPLETED',
      completionStatus
    }
  })

const addWorkout = (id: string, extra: object) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      source: id,
      externalId: id,
      type: 'Ride',
      title: 'Ride',
      date: new Date('2026-11-20T08:00:00Z'),
      durationSec: 1200,
      ...extra
    }
  })

/** `hidden` was a copy of `visible` and now replaces it. */
async function promote(
  planOfHidden: string | null,
  planOfVisible: string | null,
  otherCopies: string[] = [],
  extra: object = {}
) {
  await addWorkout('visible', { plannedWorkoutId: planOfVisible, ...extra })
  await addWorkout('hidden', {
    plannedWorkoutId: planOfHidden,
    isDuplicate: true,
    duplicateOf: 'visible',
    ...extra
  })
  const workouts = await prisma.workout.findMany({ where: { userId } })
  await deduplicationService.mergeDuplicateGroup({
    // A repair hands over its workouts as if none had been hidden
    workouts: workouts.map((w) => ({
      ...w,
      isDuplicate: false,
      duplicateOf: null,
      storedDuplicateOf: w.duplicateOf
    })),
    bestWorkoutId: 'hidden',
    toDelete: [...otherCopies, 'visible']
  })
  const winner = await prisma.workout.findUniqueOrThrow({ where: { id: 'hidden' } })
  expect(winner.isDuplicate).toBe(false)
  const plans = await prisma.plannedWorkout.findMany({ where: { userId } })
  return {
    planOfWinner: winner.plannedWorkoutId,
    ...Object.fromEntries(plans.map((plan) => [plan.id, plan.completionStatus]))
  }
}

describe('plans when a hidden copy becomes the visible one (CW-1344)', () => {
  const clear = () => prisma.user.deleteMany({ where: { id: userId } })
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'promotion@example.test' } })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('completes its own plan when the visible copy has none', async () => {
    await addPlan('own', 'PENDING')
    expect(await promote('own', null)).toEqual({ planOfWinner: 'own', own: 'COMPLETED' })
  })

  it('keeps the plan the athlete linked to the visible copy', async () => {
    // Left from before the athlete linked the visible copy to another plan
    await addPlan('own', 'PENDING')
    await addPlan('other', 'COMPLETED')
    expect(await promote('own', 'other')).toEqual({
      planOfWinner: 'other',
      own: 'PENDING',
      other: 'COMPLETED'
    })
  })

  it('takes the plan of the visible copy before that of a hidden one', async () => {
    await addPlan('stale', 'PENDING')
    await addPlan('other', 'COMPLETED')
    // Added first, so that the database returns it first
    await addWorkout('third', { plannedWorkoutId: 'stale', isDuplicate: true })
    expect(await promote(null, 'other', ['third'])).toEqual({
      planOfWinner: 'other',
      stale: 'PENDING',
      other: 'COMPLETED'
    })
  })

  it('does not bring back a plan after the athlete unlinked the activity', async () => {
    await addPlan('own', 'PENDING')
    const unlinked = { autoLinkDisabledAt: new Date() }
    expect(await promote('own', null, [], unlinked)).toEqual({ planOfWinner: null, own: 'PENDING' })
    const workouts = await prisma.workout.findMany({ where: { userId } })
    expect(workouts.every((w) => w.autoLinkDisabledAt)).toBe(true)
  })

  it('takes over the completed plan when its own was skipped', async () => {
    await addPlan('own', 'SKIPPED')
    await addPlan('other', 'COMPLETED')
    expect(await promote('own', 'other')).toEqual({
      planOfWinner: 'other',
      own: 'SKIPPED',
      other: 'COMPLETED'
    })
  })

  it('leaves the skipped plan of the other copy skipped', async () => {
    await addPlan('own', 'PENDING')
    await addPlan('other', 'SKIPPED')
    expect(await promote('own', 'other')).toEqual({
      planOfWinner: 'own',
      own: 'COMPLETED',
      other: 'SKIPPED'
    })
  })

  it('gives hidden copies the plan the athlete links by hand (CW-1441)', async () => {
    await addPlan('old', 'PENDING')
    await addPlan('new', 'PENDING')
    await addWorkout('visible', {})
    await addWorkout('unrelated', { plannedWorkoutId: 'old', isDuplicate: true })
    await addWorkout('hidden', {
      plannedWorkoutId: 'old',
      isDuplicate: true,
      duplicateOf: 'visible'
    })
    for (const workoutId of ['hidden', 'unrelated']) {
      await prisma.planAdherence.create({ data: { workoutId, plannedWorkoutId: 'old' } })
    }

    const workout = await prisma.workout.findUniqueOrThrow({ where: { id: 'visible' } })
    await prisma.$transaction((tx) => linkWorkoutToPlannedWorkout(tx, workout, 'new'))

    const workouts = await prisma.workout.findMany({ where: { userId }, orderBy: { id: 'asc' } })
    expect(workouts.map((w) => [w.id, w.plannedWorkoutId])).toEqual([
      ['hidden', 'new'],
      ['unrelated', 'old'],
      ['visible', 'new']
    ])
    const adherence = await prisma.planAdherence.findMany({ where: { workout: { userId } } })
    expect(adherence.map((row) => row.workoutId)).toEqual(['unrelated'])
  })

  it('does not link a hidden copy that never had a plan (CW-1441)', async () => {
    await addPlan('new', 'PENDING')
    await addWorkout('visible', {})
    await addWorkout('hidden', { isDuplicate: true, duplicateOf: 'visible' })

    const workout = await prisma.workout.findUniqueOrThrow({ where: { id: 'visible' } })
    await prisma.$transaction((tx) => linkWorkoutToPlannedWorkout(tx, workout, 'new'))

    const hidden = await prisma.workout.findUniqueOrThrow({ where: { id: 'hidden' } })
    expect(hidden.plannedWorkoutId).toBeNull()
  })
})
