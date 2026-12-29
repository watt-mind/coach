import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  sendWorkoutToGarmin,
  syncSentGarminWorkouts
} from '../../server/utils/garmin-training-publish'
import { sportSettingsRepository } from '../../server/utils/repositories/sportSettingsRepository'
import { loadPlannedWorkoutPublishContext } from '../../server/utils/planned-workout-publish-guards'

const userId = 'garmin-sent-user'
const workoutId = 'garmin-sent-workout'
const now = new Date('2026-12-20T10:00:00Z')
const day = (date: string) => new Date(`${date}T00:00:00Z`)

/** What the athlete has at Garmin. */
const workouts = new Map<string, any>()
const schedules = new Map<string, any>()
let requests: string[] = []
let failWith = 0
let failOn = ''
let nextId = 100

async function garmin(input: any, init: any = {}) {
  const [, kind, id] = String(input).match(/training-api\/(workout\/v2|schedule)\/?(\d+)?$/)!
  const store = kind === 'schedule' ? schedules : workouts
  const method = init.method || 'GET'
  requests.push(`${method} ${kind}`)
  if (failWith && `${method} ${kind}`.startsWith(failOn))
    return new Response('try later', { status: failWith })
  if (method === 'POST') {
    const newId = String(nextId++)
    const saved = { ...JSON.parse(init.body), workoutId: Number(newId), ownerId: 7 }
    store.set(newId, kind === 'schedule' ? JSON.parse(init.body) : saved)
    return Response.json(kind === 'schedule' ? Number(newId) : saved)
  }
  if (!store.has(id!)) return new Response('not found', { status: 404 })
  if (method === 'GET') return Response.json(store.get(id!))
  if (method === 'DELETE') store.delete(id!)
  else store.set(id!, JSON.parse(init.body))
  return new Response(null, { status: 204 })
}

const steps = (watts: number) => ({
  steps: [
    { type: 'Active', name: 'Steady', durationSeconds: 1200, power: { value: watts, units: 'w' } }
  ]
})

async function send() {
  const integration = await prisma.integration.findFirstOrThrow({ where: { userId } })
  const loaded = await loadPlannedWorkoutPublishContext(userId, workoutId)
  if (!loaded.ok) throw new Error(loaded.error)
  await sendWorkoutToGarmin(integration, loaded.context)
  requests = []
}

const change = (data: object) => prisma.plannedWorkout.update({ where: { id: workoutId }, data })
const onlyWorkout = () => [...workouts.values()][0]

beforeEach(async () => {
  vi.stubGlobal('fetch', garmin)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  workouts.clear()
  schedules.clear()
  failWith = 0
  failOn = ''
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: {
      id: userId,
      email: 'garmin-sent@example.com',
      ftp: 200,
      integrations: {
        create: {
          provider: 'garmin',
          accessToken: 'token',
          externalUserId: 'garmin-account-a',
          refreshToken: 'refresh',
          expiresAt: new Date(Date.now() + 86_400_000),
          scope: 'WORKOUT_IMPORT'
        }
      },
      plannedWorkouts: {
        create: {
          id: workoutId,
          externalId: workoutId,
          date: day('2026-12-22'),
          title: 'Steady ride',
          type: 'Ride',
          structuredWorkout: steps(200)
        }
      }
    }
  })
  await send()
})

afterAll(async () => {
  vi.unstubAllGlobals()
  await prisma.user.deleteMany({ where: { id: userId } })
})

describe('workouts sent to Garmin', () => {
  it('asks Garmin nothing while the workout stays as it is', async () => {
    expect(workouts.size).toBe(1)
    expect([...schedules.values()]).toEqual([{ workoutId: 100, date: '2026-12-22' }])
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 0, failed: 0 })
    // Saved again, but with nothing in it that Garmin shows.
    await change({ syncStatus: 'SYNCED' })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 0, failed: 0 })
    expect(requests).toEqual([])
  })

  it('follows a new FTP, but not into a workout with its own (CW-1511)', async () => {
    const relative = {
      steps: [
        { type: 'Active', name: 'Z4', durationSeconds: 1200, power: { value: 1, units: '%ftp' } }
      ]
    }
    const low = () => onlyWorkout().segments[0].steps[0].targetValueLow
    await change({ structuredWorkout: relative })
    await syncSentGarminWorkouts(now)
    expect(low()).toBe(190)

    const setFtp = (ftp: number) =>
      prisma.sportSettings.updateMany({ where: { userId }, data: { ftp } })
    await setFtp(250)
    failWith = 503
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ failed: 1 })
    failWith = 0
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(low()).toBe(240)

    await change({ lastGenerationSettingsSnapshot: { thresholds: { ftp: 250 } } })
    await syncSentGarminWorkouts(now)
    requests = []
    await setFtp(300)
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 0, failed: 0 })
    expect(requests).toEqual([])
  })

  it('follows the FTP that is left after a sport profile was deleted (CW-1517)', async () => {
    const low = () => onlyWorkout().segments[0].steps[0].targetValueLow
    const power = { value: 1, units: '%ftp' }
    await prisma.sportSettings.updateMany({ where: { userId }, data: { ftp: 200 } })
    const { id } = await prisma.sportSettings.create({
      data: { userId, name: 'Ride', types: ['Ride'], ftp: 250 }
    })
    await change({
      structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 1200, power }] }
    })
    await syncSentGarminWorkouts(now)
    const before = low()

    await sportSettingsRepository.deleteSettings(userId, [id])
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(low()).toBeLessThan(before)
  })

  it('follows an FTP that changes while Garmin still answers', async () => {
    const power = { value: 1, units: '%ftp' }
    await change({
      structuredWorkout: { steps: [{ type: 'Active', durationSeconds: 1200, power }] }
    })
    let isChanged = false
    vi.stubGlobal('fetch', async (input: any, init: any) => {
      if (!isChanged) {
        isChanged = true
        await prisma.sportSettings.updateMany({ where: { userId }, data: { ftp: 300 } })
      }
      return garmin(input, init)
    })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(onlyWorkout().segments[0].steps[0].targetValueLow).toBe(190)

    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(onlyWorkout().segments[0].steps[0].targetValueLow).toBe(290)
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 0 })
  })

  it('follows a changed step and a new day', async () => {
    await change({ structuredWorkout: steps(250), date: day('2026-12-24') })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(workouts.size).toBe(1)
    expect(onlyWorkout().segments[0].steps[0]).toMatchObject({
      targetType: 'POWER',
      targetValueLow: 240,
      targetValueHigh: 260
    })
    expect([...schedules.values()].map((item) => item.date)).toEqual(['2026-12-24'])
  })

  it('removes a deleted workout, and only if its day is still ahead', async () => {
    await prisma.plannedWorkout.delete({ where: { id: workoutId } })
    await syncSentGarminWorkouts(new Date('2026-12-24T10:00:00Z'))
    expect(workouts.size).toBe(1)

    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 1 })
    expect(workouts.size + schedules.size).toBe(0)
    expect(await prisma.garminSentWorkout.count({ where: { userId } })).toBe(0)
  })

  it.each([
    ['Pacific/Auckland', { removed: 1, updated: 0 }],
    ['America/Los_Angeles', { removed: 0, updated: 1 }]
  ])('knows which day is over for an athlete in %s', async (timezone, expected) => {
    await prisma.user.update({ where: { id: userId }, data: { timezone } })
    await change({ date: day('2026-12-21') })
    // Tuesday the 22nd, 08:00 in Auckland and Monday the 21st, 11:00 in Los Angeles.
    await expect(syncSentGarminWorkouts(new Date('2026-12-21T19:00:00Z'))).resolves.toMatchObject(
      expected
    )
  })

  it('leaves a completed workout alone', async () => {
    await change({ structuredWorkout: steps(250), completed: true })
    await syncSentGarminWorkouts(now)
    expect(requests).toEqual([])
  })

  it('takes a skipped workout off the calendar until the skip is undone (CW-1399)', async () => {
    await change({ completionStatus: 'SKIPPED' })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 1 })
    expect(workouts.size + schedules.size).toBe(0)

    requests = []
    await change({ structuredWorkout: steps(250), date: day('2026-12-23') })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 0, updated: 0 })
    expect(requests).toEqual([])

    await change({ completionStatus: 'PENDING' })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(workouts.size).toBe(1)
    expect(onlyWorkout().segments[0].steps[0].targetValueLow).toBe(240)
    expect([...schedules.values()].map((item) => item.date)).toEqual(['2026-12-23'])
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 0 })
  })

  it('takes off a workout that was sent after it was skipped (CW-1618)', async () => {
    const { updatedAt } = await change({ completionStatus: 'SKIPPED' })
    await prisma.garminSentWorkout.update({
      where: { plannedWorkoutId: workoutId },
      data: { workoutUpdatedAt: updatedAt }
    })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 1 })
    expect(workouts.size + schedules.size).toBe(0)

    requests = []
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 0, failed: 0 })
    expect(requests).toEqual([])
  })

  it('tries again when a skipped workout could not be taken off', async () => {
    await change({ completionStatus: 'SKIPPED' })
    failWith = 503
    failOn = 'DELETE workout'
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ failed: 1 })
    failWith = 0
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 1 })
    expect(workouts.size + schedules.size).toBe(0)
  })

  it('removes a workout that became one Garmin cannot take', async () => {
    await change({ type: 'WeightTraining', structuredWorkout: { exercises: [{ name: 'Squat' }] } })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 1 })
    expect(workouts.size).toBe(0)
  })

  it('does not send a second workout when Garmin cannot be asked about the first', async () => {
    await change({ structuredWorkout: steps(250) })
    failWith = 503
    failOn = 'GET'
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ failed: 1 })
    expect(requests).toEqual(['GET workout/v2'])
    expect(workouts.size).toBe(1)
  })

  it('takes a workout off the watch that was moved to a day that is over', async () => {
    await change({ date: day('2026-12-15') })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 1 })
    expect(workouts.size + schedules.size).toBe(0)
  })

  it('finishes a send that failed halfway, without a double', async () => {
    await prisma.garminSentWorkout.deleteMany({ where: { userId } })
    await prisma.plannedWorkoutPublishTarget.deleteMany({ where: { plannedWorkoutId: workoutId } })
    workouts.clear()
    schedules.clear()
    failWith = 503
    failOn = 'POST schedule'
    await expect(send()).rejects.toThrow('503')
    failWith = 0
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(workouts.size).toBe(1)
    expect(schedules.size).toBe(1)
  })

  it('brings Garmin back when an edit is undone after it arrived only in part', async () => {
    await change({ structuredWorkout: steps(250) })
    failWith = 503
    failOn = 'PUT schedule'
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ failed: 1 })
    expect(onlyWorkout().segments[0].steps[0].targetValueLow).toBe(240)
    failWith = 0
    await change({ structuredWorkout: steps(200) })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(onlyWorkout().segments[0].steps[0].targetValueLow).toBe(190)
  })

  it('does not schedule twice after the athlete took the day off the calendar', async () => {
    schedules.clear()
    await change({ structuredWorkout: steps(250) })
    failWith = 503
    failOn = 'POST schedule'
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ failed: 1 })
    expect(await prisma.garminSentWorkout.findFirst({ where: { userId } })).toMatchObject({
      garminScheduleId: null
    })
    failWith = 0
    requests = []
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(requests[0]).toBe('DELETE workout/v2')
    expect(workouts.size).toBe(1)
    expect(schedules.size).toBe(1)
  })

  it('follows workouts that an older version sent', async () => {
    await prisma.garminSentWorkout.deleteMany({ where: { userId } })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(workouts.size).toBe(1)
    expect(schedules.size).toBe(1)
  })

  it('leaves another Garmin account of the athlete alone', async () => {
    await prisma.integration.updateMany({
      where: { userId },
      data: { externalUserId: 'garmin-account-b' }
    })
    await change({ structuredWorkout: steps(250) })
    await syncSentGarminWorkouts(now)
    expect(requests).toEqual([])
  })

  it('retries after an outage, and creates the workout again when it is gone', async () => {
    await change({ structuredWorkout: steps(250) })
    failWith = 503
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ failed: 1 })
    failWith = 0
    workouts.clear()
    schedules.clear()
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ updated: 1 })
    expect(workouts.size).toBe(1)
    expect(schedules.size).toBe(1)
    expect(await prisma.garminSentWorkout.findFirst({ where: { userId } })).toMatchObject({
      attempts: 0,
      error: null
    })
  })
})
