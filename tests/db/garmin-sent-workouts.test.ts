import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  sendWorkoutToGarmin,
  syncSentGarminWorkouts
} from '../../server/utils/garmin-training-publish'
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
let nextId = 100

async function garmin(input: any, init: any = {}) {
  const [, kind, id] = String(input).match(/training-api\/(workout\/v2|schedule)\/?(\d+)?$/)!
  const store = kind === 'schedule' ? schedules : workouts
  const method = init.method || 'GET'
  requests.push(`${method} ${kind}`)
  if (failWith) return new Response('try later', { status: failWith })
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

  it('leaves a completed workout alone', async () => {
    await change({ structuredWorkout: steps(250), completed: true })
    await syncSentGarminWorkouts(now)
    expect(requests).toEqual([])
  })

  it('removes a workout that became one Garmin cannot take', async () => {
    await change({ type: 'WeightTraining', structuredWorkout: { exercises: [{ name: 'Squat' }] } })
    await expect(syncSentGarminWorkouts(now)).resolves.toMatchObject({ removed: 1 })
    expect(workouts.size).toBe(0)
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
