import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { prisma } from '../../server/utils/db'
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
async function promote(planOfHidden: string | null, planOfVisible: string) {
  await addWorkout('visible', { plannedWorkoutId: planOfVisible })
  await addWorkout('hidden', {
    plannedWorkoutId: planOfHidden,
    isDuplicate: true,
    duplicateOf: 'visible'
  })
  const workouts = await prisma.workout.findMany({ where: { userId } })
  await deduplicationService.mergeDuplicateGroup({
    // A repair hands over its workouts as if none had been hidden
    workouts: workouts.map((w) => ({ ...w, isDuplicate: false, duplicateOf: null })),
    bestWorkoutId: 'hidden',
    toDelete: ['visible']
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

  it('completes its own plan and plans the other one again', async () => {
    await addPlan('own', 'PENDING')
    await addPlan('other', 'COMPLETED')
    expect(await promote('own', 'other')).toEqual({
      planOfWinner: 'own',
      own: 'COMPLETED',
      other: 'PENDING'
    })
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
})
