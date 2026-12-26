import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { workoutRepository } from '../../server/utils/repositories/workoutRepository'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'
import { queueUnsupportedRecords } from '../../server/utils/merged-records'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'
import { editWorkout } from '../../server/utils/services/workoutEditService'
import { dispatchTask } from '../../server/utils/task-dispatcher'

vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => ({})) }))

const userId = 'record-invalidation-user'
const backfilledAt = new Date('2026-01-01T00:00:00Z')
const time = Array.from({ length: 7 }, (_, i) => i)
const day = (n: number) => new Date(Date.UTC(2025, 10, n, 8))
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const read = (id: string) => prisma.workout.findUniqueOrThrow({ where: { id } })
const marker = async () =>
  (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).personalBestsBackfilledAt
const setMarker = (value: Date | null) =>
  prisma.user.update({ where: { id: userId }, data: { personalBestsBackfilledAt: value } })
const saveStreams = (id: string, watts: number) =>
  workoutStreamRepository.upsert(id, { time, watts: time.map(() => watts) })
const record = async () => {
  const best = await prisma.personalBest.findFirst({ where: { userId, type: 'POWER_5S' } })
  return best && { workoutId: best.workoutId, value: best.value, date: best.date }
}

async function addRide(id: string, watts: number | null, date: Date) {
  await prisma.workout.create({
    data: {
      ...{ id, userId, date, title: id, type: 'Ride', durationSec: 600 },
      ...{ source: 'manual', externalId: id }
    }
  })
  if (watts) await saveStreams(id, watts)
}

/** Runs something between the reading of the streams and the saving of the records. */
function afterReading(run: () => Promise<unknown>) {
  const find = workoutStreamRepository.findSeriesByWorkoutIds.bind(workoutStreamRepository)
  const spy = vi
    .spyOn(workoutStreamRepository, 'findSeriesByWorkoutIds')
    .mockImplementationOnce(async (...args) => {
      const streams = await find(...args)
      await run()
      return streams
    })
  return () => spy.mockRestore()
}

/** What the worker does with the last queued rebuild. */
async function runQueuedRebuild() {
  const { types, detectWorkoutId, clearedMarker } = JSON.parse(
    JSON.stringify(vi.mocked(dispatchTask).mock.lastCall![1])
  )
  expect(await pbDetectionService.rebuildPBs(userId, types)).toBe(true)
  if (detectWorkoutId) await pbDetectionService.detectPBs(detectWorkoutId)
  if (clearedMarker) await pbDetectionService.restoreBackfillMarker(userId, clearedMarker)
}

describe('records of workouts that change (CW-1465)', () => {
  beforeEach(async () => {
    vi.mocked(dispatchTask).mockClear()
    await clear()
    await prisma.user.create({
      data: { id: userId, email: `${userId}@example.test`, personalBestsBackfilledAt: backfilledAt }
    })
    await addRide('best', 300, day(10))
    await addRide('second', 220, day(12))
  })
  afterAll(async () => {
    await clear()
    await prisma.$disconnect()
  })

  it('a backfill does not store what it measured on a replaced recording', async () => {
    await setMarker(null)
    await prisma.personalBest.deleteMany({ where: { userId } })
    const restore = afterReading(() => saveStreams('best', 180))
    await pbDetectionService.backfillUserPBs(userId)
    restore()
    expect(await record()).toMatchObject({ workoutId: 'second', value: 220 })
  })

  it('an unchanged recording counts, also one in the old table', async () => {
    await prisma.workoutStreamV2.deleteMany({ where: { workoutId: 'best' } })
    await prisma.workoutStream.create({
      data: { workoutId: 'best', time, watts: time.map(() => 310) }
    })
    await prisma.personalBest.deleteMany({ where: { userId } })
    await setMarker(null)
    await pbDetectionService.backfillUserPBs(userId)
    expect(await record()).toMatchObject({ workoutId: 'best', value: 310 })
    expect(await marker()).not.toBeNull()
  })

  it('stays due when a record is removed during a backfill', async () => {
    await setMarker(null)
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockResolvedValueOnce(false)
    const restore = afterReading(() => workoutRepository.delete('best', userId))
    await pbDetectionService.backfillUserPBs(userId)
    restore()
    rebuild.mockRestore()
    expect(await marker()).toBeNull()

    await pbDetectionService.backfillUserPBs(userId)
    expect(await record()).toMatchObject({ workoutId: 'second' })
    expect(await marker()).not.toBeNull()
  })

  it('a change of the sport removes the record at once and keeps the rebuild due', async () => {
    await editWorkout(userId, await read('best'), { type: 'Walk' })
    expect(await record()).toBeNull()
    expect(await marker()).toBeNull()

    await runQueuedRebuild()
    expect(await record()).toMatchObject({ workoutId: 'second', value: 220 })
    expect(await marker()).toEqual(backfilledAt)
  })

  it('a removal after a merge keeps the rebuild due', async () => {
    await addRide('no-power', null, day(10))
    await prisma.personalBest.updateMany({ where: { userId }, data: { workoutId: 'no-power' } })
    await prisma.workout.update({
      where: { id: 'best' },
      data: { isDuplicate: true, duplicateOf: 'no-power' }
    })
    vi.mocked(dispatchTask).mockRejectedValueOnce(new Error('stop'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await queueUnsupportedRecords(userId, 'no-power')
    log.mockRestore()
    expect(await marker()).toBeNull()

    await runQueuedRebuild()
    expect(await record()).toMatchObject({ workoutId: 'second', value: 220 })
    expect(await marker()).toEqual(backfilledAt)
  })

  it('a corrected start time moves the date without reading other workouts', async () => {
    const date = new Date(day(10).getTime() + 60_000)
    const series = vi.spyOn(workoutStreamRepository, 'findSeriesByWorkoutIds')
    await editWorkout(userId, await read('best'), { date })
    expect(await record()).toEqual({ workoutId: 'best', value: 300, date })
    expect(series).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalledWith('rebuild-personal-bests', expect.anything())
    expect(await marker()).toEqual(backfilledAt)
    series.mockRestore()
  })

  it('an equal effort takes the record over when it is the earlier one now', async () => {
    await addRide('equal', 300, day(14))
    await editWorkout(userId, await read('best'), { date: day(16) })
    await runQueuedRebuild()
    expect(await record()).toMatchObject({ workoutId: 'equal', date: day(14) })

    await editWorkout(userId, await read('best'), { date: day(13) })
    await runQueuedRebuild()
    expect(await record()).toMatchObject({ workoutId: 'best', date: day(13) })
  })
})
