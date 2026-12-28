import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { relinkCorrectedWorkout } from '../../server/utils/workout-relink'

vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))

const userId = 'manual-correction-user'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })

const stateOf = async () => {
  const [{ plannedWorkoutId }, plans] = await Promise.all([
    prisma.workout.findUniqueOrThrow({ where: { id: 'mc-entry' } }),
    prisma.plannedWorkout.findMany({ where: { userId }, orderBy: { id: 'asc' } })
  ])
  return { plannedWorkoutId, completed: plans.filter((p) => p.completed).map((p) => p.id) }
}

describe('correcting the plan of a manual workout (CW-1565)', () => {
  beforeEach(async () => {
    await clear()
    await prisma.user.create({ data: { id: userId, email: 'manual-correction@example.test' } })
    for (const id of ['mc-a', 'mc-b']) {
      await prisma.plannedWorkout.create({
        data: {
          id,
          userId,
          externalId: id,
          date: new Date('2026-11-20T00:00:00Z'),
          title: id,
          type: 'Ride',
          completed: id === 'mc-a',
          completionStatus: id === 'mc-a' ? 'COMPLETED' : 'PENDING'
        }
      })
    }
    await prisma.workout.create({
      data: {
        id: 'mc-entry',
        userId,
        source: 'manual',
        externalId: 'mc-entry',
        type: 'Ride',
        title: 'Ride',
        date: new Date('2026-11-20T18:00:00Z'),
        durationSec: 2700,
        plannedWorkoutId: 'mc-a'
      }
    })
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('completes the named plan and reopens the other', async () => {
    await relinkCorrectedWorkout(userId, 'mc-entry', 'mc-b', () => {})
    expect(await stateOf()).toEqual({ plannedWorkoutId: 'mc-b', completed: ['mc-b'] })
  })

  it('removes the link', async () => {
    await relinkCorrectedWorkout(userId, 'mc-entry', null, () => {})
    expect(await stateOf()).toEqual({ plannedWorkoutId: null, completed: [] })
  })

  it('moves nothing twice, and leaves a plan done that another activity completes', async () => {
    const others = ['mc-a', 'mc-b'].map((plannedWorkoutId) => ({
      id: `other-${plannedWorkoutId}`,
      userId,
      source: 'garmin',
      externalId: `other-${plannedWorkoutId}`,
      type: 'Ride',
      title: 'Ride',
      date: new Date('2026-11-20T08:00:00Z'),
      durationSec: 2700,
      plannedWorkoutId
    }))
    await prisma.workout.createMany({ data: others })
    for (let sent = 0; sent < 2; sent++) {
      await relinkCorrectedWorkout(userId, 'mc-entry', 'mc-b', () => {})
      expect(await stateOf()).toEqual({ plannedWorkoutId: 'mc-b', completed: ['mc-a', 'mc-b'] })
    }
  })

  it('changes nothing for a plan that does not fit', async () => {
    const refuse = () => {
      throw new Error('another day')
    }
    await expect(relinkCorrectedWorkout(userId, 'mc-entry', 'mc-b', refuse)).rejects.toThrow()
    expect(await stateOf()).toEqual({ plannedWorkoutId: 'mc-a', completed: ['mc-a'] })
  })
})
