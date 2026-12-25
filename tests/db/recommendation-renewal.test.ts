import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { renewRecommendationAfterSync } from '../../server/utils/recommendation-renewal'
import { dispatchTask, isTaskRunningForUser } from '../../server/utils/task-dispatcher'

vi.mock('../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn(),
  isTaskRunningForUser: vi.fn(async () => false)
}))

const userId = 'recommendation-renewal'
const today = new Date('2026-11-09T00:00:00Z')
const day = { where: { userId_date: { userId, date: today } } }

const sync = (hasNewWellness = true) => {
  vi.setSystemTime(Date.now() + 60_000)
  return renewRecommendationAfterSync(userId, 'UTC', hasNewWellness)
}
const jobIds = () => vi.mocked(dispatchTask).mock.calls.map(([, , options]) => options?.id)

const clean = async () => {
  await prisma.auditLog.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.mocked(isTaskRunningForUser).mockResolvedValue(false)
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-09T09:00:00Z') })
  await clean()
  await prisma.user.create({
    data: {
      id: userId,
      email: `${userId}@example.test`,
      wellness: { create: { date: today, hrv: 60, sleepHours: 7.5, recoveryScore: 70 } },
      workouts: {
        create: {
          externalId: 'ride',
          source: 'manual',
          date: new Date('2026-11-08T10:00:00Z'),
          title: 'Ride',
          durationSec: 3600,
          tss: 30
        }
      },
      plannedWorkouts: {
        create: { externalId: 'plan', date: today, title: 'Intervals', type: 'Ride' }
      }
    }
  })
})
afterEach(() => {
  vi.useRealTimers()
})
afterAll(async () => {
  await clean()
  await prisma.$disconnect()
})

describe("renewing today's recommendation after a sync (CW-1349)", () => {
  it('starts one job for each change, also back to earlier values', async () => {
    expect(await sync(false)).toBe('no-new-wellness')
    expect(await sync()).toBe('started')
    expect(await sync()).toBe('current')

    await prisma.wellness.update({ ...day, data: { hrv: 45 } })
    expect(await sync(false)).toBe('started')
    await prisma.wellness.update({ ...day, data: { hrv: 60 } })
    expect(await sync(false)).toBe('started')
    expect(await sync()).toBe('current')

    expect(new Set(jobIds()).size).toBe(3)
  })

  it('uses one job for two syncs at the same time', async () => {
    await Promise.all([sync(), sync()])
    expect(new Set(jobIds()).size).toBe(1)
  })

  it('leaves changes during a run to the next sync', async () => {
    await sync()
    await prisma.wellness.update({ ...day, data: { hrv: 45 } })
    vi.mocked(isTaskRunningForUser).mockResolvedValueOnce(true)
    expect(await sync()).toBe('running')
    expect(await sync(false)).toBe('started')
  })

  it.each<[string, () => Promise<unknown>]>([
    [
      'the load of a workout',
      () => prisma.workout.updateMany({ where: { userId }, data: { tss: 150 } })
    ],
    [
      'the day of a workout',
      () =>
        prisma.workout.updateMany({
          where: { userId },
          data: { date: new Date('2026-11-06T10:00:00Z') }
        })
    ],
    [
      'a skipped workout',
      () =>
        prisma.plannedWorkout.updateMany({
          where: { userId },
          data: { completionStatus: 'SKIPPED' }
        })
    ],
    [
      'an activity linked to the planned workout',
      async () => {
        const planned = await prisma.plannedWorkout.findFirstOrThrow({ where: { userId } })
        await prisma.workout.updateMany({
          where: { userId },
          data: { plannedWorkoutId: planned.id }
        })
      }
    ],
    [
      'a meal before the workout',
      () => prisma.nutrition.create({ data: { userId, date: today, carbs: 90 } })
    ]
  ])('renews it for %s', async (_name, change) => {
    await sync()
    await change()
    expect(await sync()).toBe('started')
  })

  it('does not pay for what does not change the advice', async () => {
    await sync()
    await prisma.wellness.update({
      ...day,
      data: { steps: 9000, activeCaloriesBurned: 700, weight: 71, sleepHours: 7.52, ctl: 51 }
    })
    await prisma.workout.updateMany({ where: { userId }, data: { tss: 30.4, ctl: 51 } })
    await prisma.nutrition.create({ data: { userId, date: today, carbs: 25 } })
    expect(await sync()).toBe('current')
  })

  it('ignores food when no workout is left today', async () => {
    await prisma.plannedWorkout.deleteMany({ where: { userId } })
    await sync()
    await prisma.nutrition.create({ data: { userId, date: today, carbs: 200 } })
    expect(await sync()).toBe('current')
  })

  it('ignores the scores that Garmin lowers during the day', async () => {
    const history = [{ source: 'garmin', changes: 'created' }]
    await prisma.wellness.update({ ...day, data: { history } })
    await sync()
    await prisma.wellness.update({ ...day, data: { recoveryScore: 35, readiness: 20 } })
    expect(await sync()).toBe('current')
  })
})
