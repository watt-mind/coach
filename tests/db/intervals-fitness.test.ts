import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { IntervalsService } from '../../server/utils/services/intervalsService'
import { normalizeTSS } from '../../server/utils/normalize-tss'
import { wellnessRepository } from '../../server/utils/repositories/wellnessRepository'
import { calculatePMCForDateRange, correctWellnessLoads } from '../../server/utils/training-stress'
import { editWorkout } from '../../server/utils/services/workoutEditService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))

const userId = 'intervals-fitness-user'
const day = (n: number, hour = 0) => new Date(Date.UTC(2026, 5, n, hour))
const HUGE = { ctl: 8629, atl: 8000 }

const addWorkout = (n: number, values: object = {}) =>
  prisma.workout.create({
    data: {
      userId,
      externalId: `w-${n}`,
      source: 'intervals',
      date: day(n, 8),
      title: 'Ride',
      type: 'Ride',
      durationSec: 3600,
      tss: 50,
      ...HUGE,
      ...values
    }
  })
const addWellness = (n: number, values: object) =>
  prisma.wellness.create({ data: { userId, date: day(n), ...values } })
const workouts = () =>
  prisma.workout.findMany({ where: { userId }, orderBy: { date: 'asc' }, omit: { rawJson: true } })
const chart = async () =>
  (await calculatePMCForDateRange(day(1), day(3), userId)).map(({ ctl, atl }) => Math.max(ctl, atl))

beforeEach(async () => {
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@example.com`,
      maxHr: 190,
      restingHr: 50,
      integrations: { create: { provider: 'intervals', accessToken: 'test', ingestWorkouts: true } }
    }
  })
})
afterEach(async () => {
  await prisma.wellness.deleteMany({ where: { userId } })
  await prisma.workout.deleteMany({ where: { userId } })
  await prisma.user.delete({ where: { id: userId } })
})

describe('impossible fitness that an earlier sync stored', () => {
  it.each([
    ['wellness', { id: '2026-06-01', ...HUGE }],
    ['fitness', { id: '2026-06-01' }]
  ] as const)('goes with the next %s record, also from the workouts', async (mode, rawJson) => {
    await addWellness(1, { ...HUGE, rawJson })
    await addWorkout(1)
    await addWorkout(2)

    await IntervalsService.ingestWebhookWellnessRecords(userId, [{ id: '2026-06-01', ...HUGE }], {
      mode
    })

    const wellness = await prisma.wellness.findFirstOrThrow({ where: { userId } })
    expect(wellness).toMatchObject({ ctl: null, atl: null })
    for (const { ctl, atl } of await workouts()) {
      expect(ctl).toBeLessThan(10)
      expect(atl).toBeLessThan(20)
    }
  })

  it('still goes after a sync that failed halfway', async () => {
    await addWellness(1, HUGE)
    await addWorkout(1)
    await addWorkout(2, { ctl: 900, atl: 900 })
    const sync = () =>
      IntervalsService.ingestWebhookWellnessRecords(userId, [{ id: '2026-06-01', ...HUGE }])
    const upsert = vi
      .spyOn(wellnessRepository, 'upsert')
      .mockRejectedValueOnce(new Error('connection lost'))
    await expect(sync()).rejects.toThrow('connection lost')
    upsert.mockRestore()
    await sync()
    expect(Math.max(...(await chart()))).toBeLessThan(20)
  })

  it('leaves the day without a value, not with a count that starts at zero', async () => {
    const days = [1, 2, 3].map((n) => ({
      date: day(n),
      ...(n === 2 ? { ctl: 60, atl: 60 } : HUGE)
    }))
    for (const { date, ...loads } of days) {
      await prisma.wellness.create({ data: { userId, date, ...loads } })
    }
    const [before, real, after] = await correctWellnessLoads(userId, days)
    expect(before).toMatchObject({ ctl: null, atl: null })
    expect(real).toMatchObject({ ctl: 60, atl: 60 })
    expect(after!.ctl).toBeGreaterThan(50)
    expect(after!.ctl).toBeLessThan(60)
  })

  it('does not reach the chart until then', async () => {
    await addWellness(1, HUGE)
    await addWorkout(1)
    await addWorkout(2)
    expect(Math.max(...(await chart()))).toBeLessThan(20)
  })
})

describe('an impossible load that an earlier sync stored', () => {
  const load = 362_401
  const broken = { durationSec: 677 * 3600, tss: load, trainingLoad: load }

  it('goes with the next update, also from the days after it', async () => {
    await addWorkout(1, broken)
    await addWorkout(2)
    await IntervalsService.processWebhookEvent(userId, 'ACTIVITY_UPDATED', {
      activity: {
        id: 'w-1',
        name: 'Ride',
        type: 'Ride',
        start_date: day(1, 8).toISOString(),
        start_date_local: day(1, 8).toISOString(),
        stream_types: [],
        moving_time: broken.durationSec,
        icu_training_load: load,
        trimp: 45_000
      }
    })

    const [first] = await workouts()
    expect(first).toMatchObject({ tss: null, trainingLoad: null })
    expect(first!.ctl).toBeLessThan(10)
    expect(Math.max(...(await chart()))).toBeLessThan(20)
  })

  it('is not replaced by another one from a few heart rate samples', async () => {
    const { id } = await addWorkout(1, { ...broken, tss: null, trainingLoad: null })
    await prisma.workoutStream.create({
      data: { workoutId: id, time: [0, 1, 2], heartrate: [120, 121, 122] }
    })
    await normalizeTSS(id, userId)
    const [stored] = await workouts()
    expect(stored!.tss ?? 0).toBeLessThan(500)
    expect(stored!.hrLoad ?? 0).toBeLessThan(500)
  })
  it('does not come back when the athlete clears a correction', async () => {
    const workout = await addWorkout(1, {
      ...broken,
      tss: 80,
      manuallyEditedFields: ['tss'],
      rawJson: { icu_training_load: load, moving_time: broken.durationSec }
    })
    await editWorkout(userId, workout, { tss: null })
    const [stored] = await workouts()
    expect(stored!.trainingLoad).toBeNull()
    expect(stored!.tss ?? 0).toBeLessThan(500)
  })
})
