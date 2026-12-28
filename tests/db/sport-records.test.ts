import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { moveRecords, restoreRecords, type RecordsStep } from '../../cli/backfill/sport-records'
import { prisma } from '../../server/utils/db'
import { workoutStreamRepository } from '../../server/utils/repositories/workoutStreamRepository'
import { pbDetectionService } from '../../server/utils/services/pbDetectionService'

const userId = 'sport-records-user'
const time = Array.from({ length: 7 }, (_, i) => i)
const recently = (day: number) => new Date(Date.now() - (3 - day) * 60 * 60 * 1000)

const addWorkout = (id: string, type: string, day: number) =>
  prisma.workout.create({
    data: {
      id,
      userId,
      type,
      date: recently(day),
      title: id,
      durationSec: 600,
      source: 'manual',
      externalId: id
    }
  })
const saveStreams = (id: string, watts: number) =>
  workoutStreamRepository.upsert(id, { time, watts: time.map(() => watts) } as any)

/** A workout from before the records were kept per sport: nothing looked at it since. */
async function addOldWorkout(id: string, type: string, day: number, watts: number) {
  await addWorkout(id, type, day)
  await saveStreams(id, watts)
}

const storeRecord = (type: string, category: string, value: number, workoutId: string) =>
  prisma.personalBest.create({
    data: { userId, type, category, value, unit: 'W', workoutId, date: recently(0) }
  })
const storedRecords = async () =>
  Object.fromEntries(
    (await prisma.personalBest.findMany({ where: { userId } })).map((record) => [
      record.type,
      [record.category, record.value, record.workoutId]
    ])
  )

describe('records per sport (CW-1274)', () => {
  beforeEach(async () => {
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.user.create({
      data: { id: userId, email: 'records@example.test', personalBestsBackfilledAt: new Date() }
    })
    await addOldWorkout('good-ride', 'Ride', 0, 300)
    await addOldWorkout('good-run', 'Run', 0, 400)
    await prisma.personalBest.deleteMany({ where: { userId } })
    await prisma.metricHistory.deleteMany({ where: { userId } })
  })

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })

  it('gives a weaker ride its cycling record back and keeps the best ride', async () => {
    await storeRecord('POWER_5S', 'RUN', 400, 'good-run')
    await addWorkout('easy-ride', 'Ride', 1)
    await saveStreams('easy-ride', 200)

    expect(await storedRecords()).toEqual({
      POWER_5S: ['CYCLE', 300, 'good-ride'],
      RUN_POWER_5S: ['RUN', 400, 'good-run']
    })
    expect(await prisma.metricHistory.count({ where: { userId } })).toBe(0)
  })

  it('leaves the rest to the next profile read when it is stopped half way', async () => {
    const backfilledAt = async () =>
      (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).personalBestsBackfilledAt
    await storeRecord('POWER_5S', 'RUN', 400, 'good-run')
    const rebuild = vi.spyOn(pbDetectionService, 'rebuildPBs').mockRejectedValue(new Error('stop'))
    await expect(pbDetectionService.moveMisfiledRecords(userId, ['POWER_5S'])).rejects.toThrow()
    rebuild.mockRestore()
    expect(await backfilledAt()).toBeNull()

    await prisma.user.update({
      where: { id: userId },
      data: { personalBestsBackfilledAt: new Date() }
    })
    await prisma.personalBest.deleteMany({ where: { userId } })
    await storeRecord('POWER_5S', 'RUN', 400, 'good-run')
    await pbDetectionService.moveMisfiledRecords(userId, ['POWER_5S'])
    expect(await backfilledAt()).not.toBeNull()
  })

  it('does not celebrate a run that is weaker than an older one', async () => {
    await storeRecord('POWER_5S', 'CYCLE', 500, 'good-ride')
    await addWorkout('easy-run', 'Run', 1)
    await saveStreams('easy-run', 350)

    expect(await storedRecords()).toEqual({
      POWER_5S: ['CYCLE', 500, 'good-ride'],
      RUN_POWER_5S: ['RUN', 400, 'good-run']
    })
    expect(await prisma.metricHistory.count({ where: { userId } })).toBe(0)
  })

  it('keeps records of all sports when a stronger run arrives', async () => {
    await storeRecord('POWER_5S', 'CYCLE', 300, 'good-ride')
    await addWorkout('best-run', 'Run', 1)
    await saveStreams('best-run', 600)

    expect(await storedRecords()).toEqual({
      POWER_5S: ['CYCLE', 300, 'good-ride'],
      RUN_POWER_5S: ['RUN', 600, 'best-run']
    })
  })

  it('repairs only the given types', async () => {
    await storeRecord('POWER_5S', 'RUN', 400, 'good-run')
    await storeRecord('ELEVATION_GAIN', 'RUN', 900, 'good-run')

    expect(await pbDetectionService.moveMisfiledRecords(userId, ['POWER_5S'])).toBe(true)

    expect(await storedRecords()).toEqual({
      POWER_5S: ['CYCLE', 300, 'good-ride'],
      RUN_POWER_5S: ['RUN', 400, 'good-run'],
      ELEVATION_GAIN: ['RUN', 900, 'good-run']
    })
  })

  it('moves a handcycling record out of the cycling records when a ride arrives (CW-1465)', async () => {
    await addWorkout('handcycle', 'Handcycle', 0)
    await saveStreams('handcycle', 500)
    await prisma.personalBest.deleteMany({ where: { userId } })
    await storeRecord('POWER_5S', 'CYCLE', 500, 'handcycle')
    await addWorkout('easy-ride', 'Ride', 1)
    await saveStreams('easy-ride', 260)

    expect(await storedRecords()).toEqual({
      POWER_5S: ['CYCLE', 300, 'good-ride'],
      HANDCYCLE_POWER_5S: ['HANDCYCLE', 500, 'handcycle']
    })
  })

  it('gives up a running time of a wheelchair workout', async () => {
    await addWorkout('push', 'WheelchairRun', 0)
    await storeRecord('RUN_5K', 'RUN', 900, 'push')
    expect(await pbDetectionService.moveMisfiledRecords(userId, ['RUN_5K'])).toBe(true)
    expect(await storedRecords()).toEqual({})
  })

  it('puts the records back as they were before a repair', async () => {
    await storeRecord('POWER_5S', 'RUN', 400, 'good-run')
    const db = prisma as any
    const before = await prisma.personalBest.findMany({ where: { userId } })
    const steps: RecordsStep[] = []
    const undo = { save: (step: RecordsStep) => steps.push(JSON.parse(JSON.stringify(step))) }

    expect(await moveRecords(db, userId, ['POWER_5S'], undo as any)).toBe(true)
    const [unfinished, step] = steps
    const moved = await storedRecords()
    expect(moved).toHaveProperty('RUN_POWER_5S')

    expect(await restoreRecords(db, unfinished!, { apply: true })).toBe('unfinished')
    expect(await restoreRecords(db, step!, { apply: false })).toBe('restored')
    expect(await storedRecords()).toEqual(moved)

    expect(await restoreRecords(db, step!, { apply: true })).toBe('restored')
    const restored = await prisma.personalBest.findMany({ where: { userId } })
    expect(restored.map(({ updatedAt: _, ...record }) => record)).toEqual(
      before.map(({ updatedAt: _, ...record }) => record)
    )
    expect(await restoreRecords(db, step!, { apply: true })).toBe('already')

    await prisma.personalBest.updateMany({ where: { userId }, data: { value: 450 } })
    expect(await restoreRecords(db, step!, { apply: true })).toBe('changed')
  })
})
