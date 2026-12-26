import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import * as calculatedLoad from '../../server/utils/calculated-load'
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

describe('two edits at the same moment', () => {
  it('are checked together, also when their fields were corrected before', async () => {
    await prisma.workout.update({
      where: { id },
      data: {
        type: 'Run',
        // Not a round number, as the save has to find the row by it
        distanceMeters: 10_000.123,
        averageSpeed: 2.8,
        manuallyEditedFields: ['distanceMeters', 'durationSec']
      }
    })
    const workout = await read()
    await editWorkout(userId, workout, { durationSec: 1200 })

    await expect(editWorkout(userId, workout, { distanceMeters: 30_000 })).rejects.toMatchObject({
      statusCode: 400
    })
    expect(await read()).toMatchObject({ durationSec: 1200, distanceMeters: 10_000.123 })

    await editWorkout(userId, workout, { distanceMeters: 12_000 })
    expect(await read()).toMatchObject({ distanceMeters: 12_000, averageSpeed: 10 })
  })
})

describe('a load typed in that equals our estimate', () => {
  it('stays when the duration is corrected with it and after it', async () => {
    const options = { isLoadEntered: true }
    await prisma.workout.update({ where: { id }, data: { source: 'manual' } })
    await editWorkout(userId, await read(), { durationSec: 7200, tss: 36 }, {}, undefined, options)
    expect(await read()).toMatchObject({ durationSec: 7200, tss: 36, tssEstimate: null })

    await editWorkout(userId, await read(), { durationSec: 5400 })
    expect(await read()).toMatchObject({ durationSec: 5400, tss: 36 })
  })
})

describe('a page that sends every value back', () => {
  it('keeps the correction that another edit saved meanwhile', async () => {
    await prisma.workout.update({ where: { id }, data: { elevationGain: 500 } })
    const workout = await read()
    await editWorkout(userId, workout, { elevationGain: 700, tss: 80, trainingLoad: 80 })
    const updated = await editWorkout(userId, workout, {
      title: 'Hills',
      date: new Date(workout.date),
      durationSec: 3600,
      elevationGain: 500,
      tss: 36,
      trainingLoad: 36
    })

    const expected = { title: 'Hills', elevationGain: 700, tss: 80, trainingLoad: 80 }
    expect(updated).toMatchObject(expected)
    expect(await read()).toMatchObject(expected)
  })
})

describe('a ride moved to a date with another FTP (CW-1458)', () => {
  const movedTo = new Date('2025-06-02T08:00:00Z')

  beforeEach(async () => {
    await prisma.user.update({ where: { id: userId }, data: { ftp: 300 } })
    await prisma.workout.create({
      data: {
        userId,
        externalId: 'earlier',
        source: 'fit_file',
        date: new Date('2025-06-01T08:00:00Z'),
        title: 'Earlier ride',
        type: 'Ride',
        durationSec: 3600,
        ftp: 250,
        intensity: 0.7,
        tss: 49
      }
    })
    await prisma.workout.update({
      where: { id },
      data: { normalizedPower: 200, ftp: 200, intensity: 1, tss: 100, tssEstimate: null }
    })
    await prisma.workoutStream.create({
      data: {
        workoutId: id,
        time: Array.from({ length: 3600 }, (_, i) => i),
        watts: Array(3600).fill(200)
      }
    })
  })

  it('works out its own load again with the FTP of that date', async () => {
    await editWorkout(userId, await read(), { date: movedTo })

    expect(await read()).toMatchObject({ ftp: 250, intensity: 0.8, tss: 64 })
  })

  it('returns the values that were worked out', async () => {
    const updated = await editWorkout(userId, await read(), { date: movedTo })

    expect(updated).toMatchObject({ ftp: 250, intensity: 0.8, tss: 64 })
  })

  it('takes the FTP of that date also beside an entered load', async () => {
    const updated = await editWorkout(userId, await read(), {
      date: movedTo,
      tss: 60,
      trainingLoad: 60
    })

    const expected = { ftp: 250, intensity: 0.8, tss: 60, trainingLoad: 60 }
    expect(updated).toMatchObject(expected)
    expect(await read()).toMatchObject(expected)
  })

  it('takes the FTP of that date also after a load was entered', async () => {
    await editWorkout(userId, await read(), { tss: 60, trainingLoad: 60 })
    const updated = await editWorkout(userId, await read(), { date: movedTo })

    const expected = { ftp: 250, intensity: 0.8, tss: 60, trainingLoad: 60 }
    expect(updated).toMatchObject(expected)
    expect(await read()).toMatchObject(expected)
  })

  it('keeps its FTP beside an entered load when no power is recorded', async () => {
    await prisma.workoutStream.deleteMany({ where: { workoutId: id } })
    await editWorkout(userId, await read(), { tss: 60, trainingLoad: 60 })
    await editWorkout(userId, await read(), { date: movedTo })

    expect(await read()).toMatchObject({ ftp: 200, intensity: 1, tss: 60 })
  })

  it('takes the FTP of the last date when it is moved again during the calculation', async () => {
    const lastDate = new Date('2024-06-02T08:00:00Z')
    await prisma.workout.create({
      data: {
        userId,
        externalId: 'earliest',
        source: 'fit_file',
        date: new Date('2024-06-01T08:00:00Z'),
        title: 'Earliest ride',
        type: 'Ride',
        durationSec: 3600,
        ftp: 400,
        intensity: 0.5,
        tss: 25
      }
    })
    const save = calculatedLoad.saveCalculatedLoad
    const spy = vi
      .spyOn(calculatedLoad, 'saveCalculatedLoad')
      .mockImplementationOnce(async (...args) => {
        await editWorkout(userId, await read(), { date: lastDate })
        return save(...args)
      })
    await editWorkout(userId, await read(), { date: movedTo, tss: 60, trainingLoad: 60 })
    spy.mockRestore()

    expect(await read()).toMatchObject({ date: lastDate, ftp: 400, intensity: 0.5, tss: 60 })
  })

  it('keeps its FTP when only the time of day is corrected', async () => {
    await editWorkout(userId, await read(), { date: new Date('2027-03-01T09:30:00Z') })

    expect(await read()).toMatchObject({ ftp: 200, intensity: 1, tss: 100 })
  })

  it('leaves a load of the provider', async () => {
    await prisma.workout.update({ where: { id }, data: { trainingLoad: 100 } })

    await editWorkout(userId, await read(), { date: movedTo })

    expect(await read()).toMatchObject({ ftp: 200, intensity: 1, tss: 100 })
  })
})

describe('values that are merged into the stored ones (CW-1479)', () => {
  it('keeps what a sync saves while only the tags are edited', async () => {
    const workout = await read()
    let release = () => {}
    const isReleased = new Promise<void>((resolve) => (release = resolve))
    let sync: Promise<unknown> = Promise.resolve()
    await new Promise<void>((isWritten) => {
      // A sync does not take the lock of the athlete
      sync = prisma.$transaction(async (tx) => {
        await tx.workout.update({ where: { id }, data: { tags: ['icu:race'] } })
        isWritten()
        await isReleased
      })
    })
    const edit = editWorkout(userId, workout, {}, {}, (stored) => ({
      tags: [...stored.tags, 'local']
    }))
    // The edit waits for the row now, or has read it without a lock
    await vi.waitFor(async () => {
      const [waiting] = await prisma.$queryRaw<{ count: number }[]>`
        SELECT count(*)::int AS count FROM pg_locks WHERE NOT granted`
      expect(waiting!.count).toBeGreaterThan(0)
    })
    release()
    await Promise.all([sync, edit])

    expect((await read()).tags).toEqual(['icu:race', 'local'])
  })
})
