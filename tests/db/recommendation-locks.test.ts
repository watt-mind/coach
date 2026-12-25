import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import { enqueuePlannedWorkoutStructureGeneration } from '../../server/utils/planned-workout-structure-trigger'
import {
  acceptActivityRecommendation,
  completeProfileRecommendation
} from '../../server/utils/recommendation-actions'
import { thresholdDetectionService } from '../../server/utils/services/thresholdDetectionService'
import { beginStructureGenerationRun } from '../../server/utils/structure-generation-run'

// The generation itself needs the job queue.
vi.mock('../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: vi.fn(async () => ({ status: 'queued' }))
}))

const userId = 'recommendation-locks-user'

/** Resolves once this many statements wait for a lock. */
const waitForBlocked = (count: number) =>
  vi.waitFor(
    async () => {
      const [row] = await prisma.$queryRaw<{ blocked: number }[]>`
        SELECT count(*)::int AS blocked FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`
      expect(row!.blocked).toBe(count)
    },
    { timeout: 3000, interval: 20 }
  )

/** Runs `whileLocked` in a transaction that `lock` started; the lock ends with it. */
const holding = (
  lock: (tx: Prisma.TransactionClient) => Promise<unknown>,
  whileLocked: (tx: Prisma.TransactionClient) => Promise<unknown>
) =>
  prisma.$transaction(async (tx) => {
    await lock(tx)
    await whileLocked(tx)
  })

beforeEach(async () => {
  vi.clearAllMocks()
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: { id: userId, email: 'recommendation-locks@example.test', ftp: 250, maxHr: 195 }
  })
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

describe('accepting a recommendation (CW-1327)', () => {
  const date = new Date('2026-03-12T00:00:00Z')
  const workoutId = 'locks-workout'
  const recommendationId = 'locks-recommendation'
  const accept = () => acceptActivityRecommendation(userId, recommendationId)
  const generate = () =>
    beginStructureGenerationRun({
      plannedWorkoutId: workoutId,
      userId,
      mode: 'generate',
      source: 'api'
    })

  beforeEach(async () => {
    await prisma.plannedWorkout.create({
      data: {
        id: workoutId,
        userId,
        externalId: 'local-1',
        date,
        title: 'Intervals',
        type: 'Run',
        durationSec: 3600,
        syncStatus: 'LOCAL_ONLY'
      }
    })
    await generate()
    const { updatedAt } = await prisma.plannedWorkout.findUniqueOrThrow({
      where: { id: workoutId }
    })
    await prisma.activityRecommendation.create({
      data: {
        id: recommendationId,
        userId,
        date,
        recommendation: 'modify',
        confidence: 1,
        reasoning: 'Tired',
        plannedWorkoutId: workoutId,
        analysisJson: {
          guardrails: {
            targetPlannedWorkout: { id: workoutId, updatedAt: updatedAt.toISOString() }
          },
          suggested_modifications: { new_title: 'Easy run', new_duration_min: 30, new_tss: 20 }
        }
      }
    })
  })

  const runStatuses = async () =>
    (
      await prisma.workoutStructureGenerationRun.findMany({
        where: { plannedWorkoutId: workoutId },
        orderBy: { generationRevision: 'asc' }
      })
    ).map((run) => run.status)

  it('changes the workout once when it is accepted twice at once', async () => {
    const results = await Promise.all([accept(), accept()])

    expect(results.filter((result) => 'success' in result)).toHaveLength(1)
    expect(enqueuePlannedWorkoutStructureGeneration).toHaveBeenCalledTimes(1)
    expect(await prisma.plannedWorkout.findUnique({ where: { id: workoutId } })).toMatchObject({
      title: 'Easy run',
      durationSec: 1800
    })
    expect(await runStatuses()).toEqual(['SUPERSEDED'])
  })

  it('does not deadlock with a structure generation that starts at the same time', async () => {
    let accepted!: ReturnType<typeof accept>
    let generated!: ReturnType<typeof generate>
    await holding(
      (tx) => tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "id" = ${workoutId} FOR UPDATE`,
      async () => {
        accepted = accept()
        await waitForBlocked(1)
        generated = generate()
        await waitForBlocked(2)
      }
    )

    const [acceptResult, generateResult] = await Promise.allSettled([accepted, generated])
    expect(acceptResult).toMatchObject({ status: 'fulfilled', value: { success: true } })
    expect(generateResult).toMatchObject({ status: 'fulfilled', value: { generationRevision: 3 } })
    expect(await runStatuses()).toEqual(['SUPERSEDED', 'PENDING'])
  })
})

describe('completing a threshold recommendation (CW-1327)', () => {
  const profileIds = { default: 'locks-default', ride: 'locks-ride', run: 'locks-run' }

  beforeEach(async () => {
    await prisma.sportSettings.createMany({
      data: [
        { id: profileIds.default, name: 'Default', isDefault: true, types: [], maxHr: 195 },
        { id: profileIds.ride, name: 'Ride', types: ['Ride'], maxHr: 180 },
        { id: profileIds.run, name: 'Run', types: ['Run'], maxHr: 195 }
      ].map((profile) => ({ ...profile, userId, ftp: 250, externalId: profile.id }))
    })
    await prisma.workout.createMany({
      data: ['Ride', 'Run'].map((type) => ({
        id: `locks-${type.toLowerCase()}-workout`,
        userId,
        externalId: type,
        source: 'manual',
        date: new Date('2026-03-01T06:00:00Z'),
        title: type,
        type,
        durationSec: 3600
      }))
    })
  })

  const detect = (
    metric: 'FTP' | 'MAX_HR',
    sport: 'ride' | 'run',
    oldValue: number,
    newValue: number
  ) =>
    thresholdDetectionService.createThresholdRecommendation(
      userId,
      `locks-${sport}-workout`,
      metric,
      oldValue,
      newValue,
      newValue,
      sport === 'ride' ? 'Ride' : 'Run',
      new Date('2026-03-01T06:00:00Z'),
      undefined,
      true,
      undefined,
      profileIds[sport]
    )
  const cards = async () =>
    (await prisma.recommendation.findMany({ where: { userId } }))
      .map(({ id, status, history }) => ({ id, status, newValue: (history as any).newValue }))
      .sort((a, b) => a.newValue - b.newValue)
  const stored = async (field: 'ftp' | 'maxHr') => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
    const profiles = await prisma.sportSettings.findMany({ where: { userId } })
    const of = (id: string) => profiles.find((profile) => profile.id === id)![field]
    return {
      user: user[field],
      default: of(profileIds.default),
      ride: of(profileIds.ride),
      run: of(profileIds.run)
    }
  }

  it('keeps the maximum heart rates of a ride and a run apart', async () => {
    await detect('MAX_HR', 'run', 195, 199)
    await detect('MAX_HR', 'ride', 180, 184)
    const [ride, run] = await cards()
    expect([ride?.newValue, run?.newValue]).toEqual([184, 199])

    await expect(completeProfileRecommendation(userId, ride!.id)).resolves.toMatchObject({
      success: true
    })
    expect(await stored('maxHr')).toEqual({ user: 195, default: 195, ride: 184, run: 195 })

    await expect(completeProfileRecommendation(userId, run!.id)).resolves.toMatchObject({
      success: true
    })
    expect(await stored('maxHr')).toEqual({ user: 199, default: 199, ride: 184, run: 199 })
  })

  it('applies the value when it is completed twice at once', async () => {
    await detect('FTP', 'ride', 250, 262)
    const [card] = await cards()

    const results = await Promise.all([
      completeProfileRecommendation(userId, card!.id),
      completeProfileRecommendation(userId, card!.id)
    ])

    expect(results).toMatchObject([{ success: true }, { success: true }])
    expect(await stored('ftp')).toEqual({ user: 262, default: 262, ride: 262, run: 250 })
    expect(await cards()).toMatchObject([{ status: 'COMPLETED' }])
  })

  it('keeps a completed one as it is when a detection comes at the same time', async () => {
    await detect('FTP', 'ride', 250, 262)
    const [card] = await cards()

    let detected!: Promise<unknown>
    await holding(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Recommendation" WHERE "id" = ${card!.id} FOR UPDATE`,
      async (tx) => {
        detected = detect('FTP', 'ride', 250, 265)
        await waitForBlocked(1)
        await tx.recommendation.update({ where: { id: card!.id }, data: { status: 'COMPLETED' } })
      }
    )
    await detected

    expect(await cards()).toMatchObject([
      { id: card!.id, status: 'COMPLETED', newValue: 262 },
      { status: 'ACTIVE', newValue: 265 }
    ])
  })
})
