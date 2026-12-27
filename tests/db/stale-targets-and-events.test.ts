import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import {
  movePlannedWorkoutForUser,
  updatePlannedWorkoutForUser
} from '../../server/utils/planned-workout-service'
import { dispatchTask } from '../../server/utils/task-dispatcher'
import { metabolicService } from '../../server/utils/services/metabolicService'

vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn(async () => {}) }))

const userId = 'stale-values-user'
const day = (key: string) => new Date(`${key}T00:00:00Z`)
const clear = async () => {
  await prisma.syncQueue.deleteMany({ where: { userId } })
  await prisma.user.deleteMany({ where: { id: userId } })
}

beforeEach(async () => {
  await clear()
  await prisma.user.create({ data: { id: userId, email: 'stale-values@example.test' } })
})
afterAll(async () => {
  await clear()
  await prisma.$disconnect()
})

describe('an event that only the publish target names (CW-1511)', () => {
  const plan = (id: string, externalId: string, target?: string) =>
    prisma.plannedWorkout.create({
      data: {
        id,
        userId,
        externalId,
        date: day('2027-03-01'),
        title: 'Ride',
        type: 'Ride',
        ...(target && {
          publishTargets: {
            create: { provider: 'intervals', externalId: target, createdByCoachWatts: true }
          }
        })
      }
    })
  const read = (id: string) => prisma.plannedWorkout.findUniqueOrThrow({ where: { id } })

  beforeEach(async () => {
    await prisma.integration.create({
      data: { userId, provider: 'intervals', accessToken: 'token' }
    })
  })

  it('gets the new date of a moved workout', async () => {
    await plan('stale-1', 'ai-gen-1', '456')
    await movePlannedWorkoutForUser(userId, 'stale-1', '2027-03-03')

    expect(await read('stale-1')).toMatchObject({ externalId: '456', syncStatus: 'PENDING' })
    expect(await prisma.syncQueue.findMany({ where: { userId } })).toMatchObject([
      { entityId: 'stale-1', operation: 'UPDATE', payload: { externalId: '456' } }
    ])
  })

  it('is left to the workout that an import made of it', async () => {
    await plan('stale-1', 'ai-gen-1', '456')
    await plan('stale-2', '456')
    await movePlannedWorkoutForUser(userId, 'stale-1', '2027-03-03')

    expect(await read('stale-1')).toMatchObject({ externalId: 'ai-gen-1', date: day('2027-03-03') })
    expect(await prisma.syncQueue.count({ where: { userId } })).toBe(0)
  })

  it('lets a workout be published that was skipped for long and is moved', async () => {
    await plan('stale-1', 'ai-gen-1')
    const isSkipped = { completionStatus: 'SKIPPED' as const }
    await prisma.plannedWorkout.update({ where: { id: 'stale-1' }, data: isSkipped })
    await prisma.syncQueue.create({
      data: {
        userId,
        entityType: 'planned_workout',
        entityId: 'stale-1',
        operation: 'CREATE',
        payload: {},
        updatedAt: new Date(Date.now() - 10 * 86_400_000)
      }
    })
    await movePlannedWorkoutForUser(userId, 'stale-1', '2027-03-03')

    // The queue only looks at what was touched in the last week
    const item = await prisma.syncQueue.findFirstOrThrow({ where: { userId } })
    expect(item.status).toBe('PENDING')
    expect(Date.now() - item.updatedAt.getTime()).toBeLessThan(60_000)
    expect(dispatchTask).toHaveBeenCalledWith('process-sync-queue', {})
  })

  it('is not doubled by an edit', async () => {
    const requests: string[] = []
    vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
      requests.push(`${init.method} ${String(input).split('/').at(-1)}`)
      return new Response('later', { status: 503 })
    })
    await plan('stale-1', 'ai-gen-1', '456')
    await updatePlannedWorkoutForUser(userId, 'stale-1', { title: 'Long ride' })
    vi.unstubAllGlobals()

    expect(requests.every((request) => request.startsWith('PUT 456'))).toBe(true)
    expect(await read('stale-1')).toMatchObject({ externalId: '456', title: 'Long ride' })
    expect(await prisma.syncQueue.findFirst({ where: { userId } })).toMatchObject({
      operation: 'UPDATE'
    })
  })
})

describe('a nutrition analysis after new targets (CW-1511)', () => {
  const date = day('2027-03-01')
  const save = (calories: number, fluid = 3000) =>
    metabolicService.saveFuelingPlan(userId, date, {
      windows: [],
      dailyTotals: { calories, carbs: 300, protein: 120, fat: 70, fluid }
    })
  const analyze = (aiAnalysisStatus: string) =>
    prisma.nutrition.update({
      where: { userId_date: { userId, date } },
      data: {
        aiAnalysisStatus,
        aiAnalysis: 'On target',
        aiAnalyzedAt: new Date(),
        adherenceScore: 9,
        waterMl: 2000
      }
    })
  const read = () =>
    prisma.nutrition.findUniqueOrThrow({ where: { userId_date: { userId, date } } })

  it.each([
    ['COMPLETED', 'OUTDATED'],
    ['PROCESSING', 'OUTDATED'],
    // The waiting run reads the new targets
    ['PENDING', 'PENDING'],
    ['FAILED', 'FAILED']
  ])('takes back the scores of one that is %s', async (status, expected) => {
    await save(2500)
    await analyze(status)
    await save(2500)
    expect(await read()).toMatchObject({ aiAnalysisStatus: status, adherenceScore: 9 })

    await save(2100)
    expect(await read()).toMatchObject({
      aiAnalysisStatus: expected,
      aiAnalysis: null,
      adherenceScore: null,
      caloriesGoal: 2100
    })
  })

  it('notices a new fluid target', async () => {
    await save(2500)
    await analyze('COMPLETED')
    await save(2500, 4000)
    expect(await read()).toMatchObject({ aiAnalysisStatus: 'OUTDATED' })
  })
})
