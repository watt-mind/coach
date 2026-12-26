import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import * as streams from '../../server/utils/repositories/workoutStreamRepository'
import { editWorkout } from '../../server/utils/services/workoutEditService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))

const userId = 'load-edit-user'
const id = 'load-edit-workout'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const read = () => prisma.workout.findUniqueOrThrow({ where: { id } })

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'load-edit@example.test' } })
  await prisma.workout.create({
    data: {
      id,
      userId,
      externalId: id,
      source: 'fit_file',
      date: new Date('2027-03-01T08:00:00Z'),
      title: 'Ride',
      type: 'Ride',
      durationSec: 3600,
      tss: 36,
      tssEstimate: 36
    }
  })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

describe('a load entered while the duration is edited (CW-1423)', () => {
  it('wins when it is saved during the recalculation', async () => {
    const workout = await read()
    const attach = streams.attachStreamToWorkout
    const spy = vi.spyOn(streams, 'attachStreamToWorkout').mockImplementationOnce((async (
      row: any
    ) => {
      await editWorkout(userId, await read(), { tss: 0, trainingLoad: 0 })
      return attach(row)
    }) as any)
    const updated = await editWorkout(userId, workout, { durationSec: 7200 })
    spy.mockRestore()

    expect(updated.tss).toBe(0)
    expect(await read()).toMatchObject({ tss: 0, trainingLoad: 0, durationSec: 7200 })
  })

  it('wins, and stays marked, when it is saved before the duration', async () => {
    const workout = await read()
    await editWorkout(userId, workout, { tss: 0, trainingLoad: 0 })
    await editWorkout(userId, workout, { durationSec: 7200 })

    const saved = await read()
    expect(saved).toMatchObject({ tss: 0, durationSec: 7200 })
    expect([...saved.manuallyEditedFields].sort()).toEqual(['durationSec', 'trainingLoad', 'tss'])
  })

  it('follows the duration without one', async () => {
    await editWorkout(userId, await read(), { durationSec: 7200 })
    expect(await read()).toMatchObject({ tss: 72, tssEstimate: 72 })
  })
})
