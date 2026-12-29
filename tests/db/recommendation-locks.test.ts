import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../server/utils/db'
import { enqueuePlannedWorkoutStructureGeneration } from '../../server/utils/planned-workout-structure-trigger'
import {
  acceptActivityRecommendation,
  completeProfileRecommendation
} from '../../server/utils/recommendation-actions'
import {
  createIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout
} from '../../server/utils/intervals'
import { userRepository } from '../../server/utils/repositories/userRepository'
import { thresholdDetectionService } from '../../server/utils/services/thresholdDetectionService'
import { processSyncQueueItem } from '../../server/utils/intervals-sync'
import { planningTools } from '../../server/utils/ai-tools/planning'
import { lockUser } from '../../server/utils/user-lock'
import { beginStructureGenerationRun } from '../../server/utils/structure-generation-run'

// The generation itself needs the job queue.
vi.mock('../../server/utils/planned-workout-structure-trigger', () => ({
  enqueuePlannedWorkoutStructureGeneration: vi.fn(async () => ({ status: 'queued' }))
}))

vi.mock('../../server/utils/intervals', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  updateIntervalsPlannedWorkout: vi.fn(),
  createIntervalsPlannedWorkout: vi.fn()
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

describe('steps from the chat for a workout that is being generated (CW-1501)', () => {
  it('does not deadlock with another generation that starts at the same time', async () => {
    const workoutId = 'locks-chat-workout'
    await prisma.plannedWorkout.create({
      data: {
        id: workoutId,
        userId,
        externalId: 'local-1',
        date: new Date('2026-03-12T00:00:00Z'),
        title: 'Intervals',
        type: 'Ride',
        durationSec: 3600,
        syncStatus: 'LOCAL_ONLY'
      }
    })
    const generate = () =>
      beginStructureGenerationRun({
        plannedWorkoutId: workoutId,
        userId,
        mode: 'generate',
        source: 'api'
      })
    await generate()
    const tools = planningTools(userId, 'UTC', { aiRequireToolApproval: false } as any)
    const structured_workout = {
      steps: [
        {
          type: 'Active',
          name: 'Ride',
          durationSeconds: 1800,
          power: { value: 200, units: 'W' }
        }
      ]
    }

    let edited!: Promise<unknown>
    let generated!: ReturnType<typeof generate>
    await holding(
      (tx) => tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "id" = ${workoutId} FOR UPDATE`,
      async () => {
        edited = (tools.set_planned_workout_structure as any).execute({
          workout_id: workoutId,
          structured_workout
        })
        await waitForBlocked(1)
        generated = generate()
        await waitForBlocked(2)
      }
    )

    const results = await Promise.allSettled([edited, generated])
    expect(results).toMatchObject([
      { status: 'fulfilled', value: { success: true } },
      { status: 'fulfilled', value: { runId: expect.any(String) } }
    ])
  })
})

describe('publishing an accepted recommendation (CW-1338)', () => {
  const date = new Date('2026-03-12T00:00:00Z')
  const workoutId = 'locks-published-workout'
  const recommendationId = 'locks-published-recommendation'
  const accept = () => acceptActivityRecommendation(userId, recommendationId)
  const saved = () => prisma.plannedWorkout.findUniqueOrThrow({ where: { id: workoutId } })
  const updateEvent = vi.mocked(updateIntervalsPlannedWorkout)

  const advise = async (new_type: string, local = false) => {
    const { updatedAt } = await prisma.plannedWorkout.create({
      data: {
        id: workoutId,
        userId,
        externalId: local ? 'local-1' : '12345',
        date,
        title: 'Intervals',
        type: 'Run',
        durationSec: 3600,
        tss: 61.7,
        syncStatus: local ? 'LOCAL_ONLY' : 'SYNCED'
      }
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
          suggested_modifications: { new_type }
        }
      }
    })
  }

  beforeEach(async () => {
    await prisma.integration.create({
      data: { userId, provider: 'intervals', accessToken: 'token' }
    })
    updateEvent.mockReset().mockResolvedValue({ id: 12345 } as any)
    vi.mocked(createIntervalsPlannedWorkout)
      .mockReset()
      .mockResolvedValue({ id: 67890 } as any)
  })

  it('marks a published rest day as synchronized', async () => {
    await advise('Rest')
    await expect(accept()).resolves.toMatchObject({ success: true })

    expect(updateEvent).toHaveBeenCalledTimes(1)
    expect(await saved()).toMatchObject({
      type: 'Rest',
      syncStatus: 'SYNCED',
      modifiedLocally: false
    })
  })

  it('does so when the event had to be created again', async () => {
    await advise('Rest')
    updateEvent.mockRejectedValue(new Error('Intervals API error: 404'))
    await accept()

    expect(await saved()).toMatchObject({
      externalId: '67890',
      syncStatus: 'SYNCED',
      modifiedLocally: false
    })
  })

  it.each([false, true])(
    'does so when the steps cannot be generated (local before: %s)',
    async (local) => {
      vi.mocked(enqueuePlannedWorkoutStructureGeneration).mockResolvedValueOnce({
        status: 'failed'
      } as any)
      await advise('Ride', local)
      await accept()

      expect(await saved()).toMatchObject({
        type: 'Ride',
        syncStatus: 'SYNCED',
        modifiedLocally: false
      })
    }
  )

  it('leaves a workout alone that was edited while it was being published', async () => {
    await advise('Rest')
    updateEvent.mockImplementation(async () => {
      await prisma.plannedWorkout.update({ where: { id: workoutId }, data: { title: 'Walk' } })
      return { id: 12345 } as any
    })
    await accept()

    expect(await saved()).toMatchObject({
      title: 'Walk',
      syncStatus: 'PENDING',
      modifiedLocally: true
    })
  })

  it('stays pending until the queued retry succeeds', async () => {
    await advise('Rest')
    updateEvent.mockRejectedValueOnce(new Error('Intervals is down'))
    await accept()

    expect(await saved()).toMatchObject({
      syncStatus: 'PENDING',
      modifiedLocally: true,
      syncError: 'Intervals is down'
    })

    const [item] = await prisma.syncQueue.findMany({ where: { userId, status: 'PENDING' } })
    await expect(processSyncQueueItem(item)).resolves.toBe(true)
    expect(await saved()).toMatchObject({
      syncStatus: 'SYNCED',
      modifiedLocally: false,
      syncError: null
    })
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

  it('measures a ride from before the acceptance against the FTP of its day (CW-1431)', async () => {
    const yesterday = new Date(Date.now() - 86_400_000)
    await detect('FTP', 'ride', 250, 262)
    const [card] = await cards()
    await completeProfileRecommendation(userId, card!.id)

    expect(await userRepository.findFtpForDate(userId, yesterday, 'Ride')).toBe(250)
    expect(await userRepository.findFtpForDate(userId, new Date(Date.now() + 1000), 'Ride')).toBe(
      262
    )
  })

  it('keeps the power of a run out of the cycling FTP (CW-1406)', async () => {
    const before = await stored('ftp')
    // Such a run shares its profile with rides, or has none and falls back to the general one
    await prisma.sportSettings.update({
      where: { id: profileIds.ride },
      data: { types: ['Ride', 'Run'] }
    })
    await thresholdDetectionService.createThresholdRecommendation(
      userId,
      'locks-run-workout',
      'FTP',
      250,
      310,
      320,
      'Ride',
      new Date('2026-03-01T06:00:00Z'),
      undefined,
      true,
      undefined,
      profileIds.ride
    )
    const [card] = await cards()
    expect(await completeProfileRecommendation(userId, card!.id)).toMatchObject({
      code: 'conflict'
    })
    expect(await stored('ftp')).toEqual(before)
    expect((await cards())[0]!.status).toBe('ACTIVE')

    // A run with a profile of its own still raises that one
    await prisma.recommendation.deleteMany({ where: { userId } })
    await detect('FTP', 'run', 250, 310)
    const [own] = await cards()
    expect(await completeProfileRecommendation(userId, own!.id)).toMatchObject({ success: true })
    expect(await stored('ftp')).toEqual({ ...before, run: 310 })
  })

  it('refuses a version that is no longer the current one (CW-1338)', async () => {
    await detect('FTP', 'ride', 250, 262)
    const [seen] = await prisma.recommendation.findMany({ where: { userId } })
    await prisma.recommendation.update({
      where: { id: seen!.id },
      data: { generatedAt: new Date(seen!.generatedAt.getTime() - 60_000) }
    })
    const opened = new Date(seen!.generatedAt.getTime() - 60_000).toISOString()
    await detect('FTP', 'ride', 250, 270)

    await expect(completeProfileRecommendation(userId, seen!.id, opened)).resolves.toMatchObject({
      code: 'conflict',
      error: expect.stringContaining('was updated after you opened it')
    })
    expect((await stored('ftp')).ride).toBe(250)
    expect(await cards()).toMatchObject([{ status: 'ACTIVE', newValue: 270 }])

    const current = await prisma.recommendation.findUniqueOrThrow({ where: { id: seen!.id } })
    await expect(
      completeProfileRecommendation(userId, seen!.id, current.generatedAt.toISOString())
    ).resolves.toMatchObject({ success: true })
    expect((await stored('ftp')).ride).toBe(270)
  })

  describe('with a higher maximum heart rate waiting (CW-1338)', () => {
    const secondRide = 'locks-second-ride-workout'
    const detectLower = (oldValue = 180) =>
      thresholdDetectionService.createThresholdRecommendation(
        userId,
        secondRide,
        'MAX_HR',
        oldValue,
        185,
        185,
        'Ride',
        new Date('2026-03-02T06:00:00Z'),
        undefined,
        true,
        undefined,
        profileIds.ride
      )

    beforeEach(async () => {
      await prisma.workout.create({
        data: {
          id: secondRide,
          userId,
          externalId: 'second',
          source: 'manual',
          date: new Date('2026-03-02T06:00:00Z'),
          title: 'Ride',
          type: 'Ride',
          durationSec: 3600
        }
      })
    })

    it('keeps it', async () => {
      await detect('MAX_HR', 'ride', 180, 191)

      await expect(detectLower()).resolves.toBeNull()
      expect(await cards()).toMatchObject([{ status: 'ACTIVE', newValue: 191 }])
    })

    it('keeps the higher one of two detections at the same time', async () => {
      await Promise.all([detectLower(), detect('MAX_HR', 'ride', 180, 191)])

      expect(await cards()).toMatchObject([{ status: 'ACTIVE', newValue: 191 }])
    })

    it('keeps it applicable after the athlete changed the setting', async () => {
      await detect('MAX_HR', 'ride', 180, 191)
      await prisma.sportSettings.update({ where: { id: profileIds.ride }, data: { maxHr: 183 } })
      await detectLower(183)

      const [card] = await prisma.recommendation.findMany({ where: { userId } })
      expect(card!.description).toContain('191 bpm instead of 183 bpm')
      await expect(completeProfileRecommendation(userId, card!.id)).resolves.toMatchObject({
        success: true
      })
      expect((await stored('maxHr')).ride).toBe(191)
    })

    it('replaces it when its workout was deleted', async () => {
      await detect('MAX_HR', 'ride', 180, 191)
      await prisma.workout.delete({ where: { id: 'locks-ride-workout' } })

      await expect(detectLower()).resolves.toMatchObject({ recommendationId: expect.any(String) })
      expect(await cards()).toMatchObject([{ status: 'ACTIVE', newValue: 185 }])
    })

    it('replaces it when the same workout now shows less', async () => {
      await detect('MAX_HR', 'ride', 180, 191)
      await detect('MAX_HR', 'ride', 180, 186)

      expect(await cards()).toMatchObject([{ status: 'ACTIVE', newValue: 186 }])
    })

    it.each([
      [191, 191],
      [170, 185]
    ])('with a recorded peak of %s now, %s waits', async (peak, waiting) => {
      await detect('MAX_HR', 'ride', 180, 191)
      const time = Array.from({ length: 600 }, (_, second) => second)
      await prisma.workoutStreamV2.create({
        data: { workoutId: 'locks-ride-workout', time, heartrate: time.map(() => peak) }
      })
      await detectLower()

      expect(await cards()).toMatchObject([{ status: 'ACTIVE', newValue: waiting }])
    })
  })

  it('makes none for a workout that is merged at the same time', async () => {
    let detected!: Promise<unknown>
    await holding(
      (tx) =>
        tx.workout.update({
          where: { id: 'locks-ride-workout' },
          data: { isDuplicate: true, duplicateOf: 'locks-run-workout' }
        }),
      async () => {
        detected = detect('FTP', 'ride', 250, 265)
        await waitForBlocked(1)
      }
    )

    await expect(detected).resolves.toBeNull()
    expect(await cards()).toEqual([])
    expect(await prisma.metricHistory.count({ where: { userId } })).toBe(0)
  })

  it('does not deadlock with a merge and a completion (CW-1482)', async () => {
    await detect('FTP', 'ride', 250, 262)
    const [card] = await cards()

    let detected!: Promise<unknown>
    let completed!: Promise<unknown>
    // As a merge does: the athlete first, then the workout that the detection is about
    await holding(
      (tx) => lockUser(tx, userId),
      async (tx) => {
        detected = detect('FTP', 'ride', 250, 265)
        await waitForBlocked(1)
        completed = completeProfileRecommendation(userId, card!.id)
        await waitForBlocked(2)
        await tx.workout.update({ where: { id: 'locks-ride-workout' }, data: { title: 'Merged' } })
      }
    )

    await expect(detected).resolves.toMatchObject({ recommendationId: expect.any(String) })
    await expect(completed).resolves.toMatchObject({ success: true })
  })

  it('keeps the version of a recommendation that is detected again (CW-1482)', async () => {
    await detect('FTP', 'ride', 250, 262.4)
    const [seen] = await prisma.recommendation.findMany({ where: { userId } })

    await expect(detect('FTP', 'ride', 250, 262.4)).resolves.toBeNull()

    await expect(
      completeProfileRecommendation(userId, seen!.id, seen!.generatedAt.toISOString())
    ).resolves.toMatchObject({ success: true })
  })

  it('does not bring a dismissed value of a workout back when it is analyzed again', async () => {
    await detect('FTP', 'ride', 250, 262)
    await prisma.recommendation.updateMany({ where: { userId }, data: { status: 'DISMISSED' } })

    await expect(detect('FTP', 'ride', 250, 262)).resolves.toBeNull()
    expect(await cards()).toMatchObject([{ status: 'DISMISSED' }])
    await expect(detect('FTP', 'ride', 250, 265)).resolves.toMatchObject({
      recommendationId: expect.any(String)
    })
  })

  it('keeps a dismissed value away while another workout has a card (CW-1514)', async () => {
    await detect('FTP', 'ride', 250, 270)
    await prisma.recommendation.updateMany({ where: { userId }, data: { status: 'DISMISSED' } })
    const dismissed = await prisma.recommendation.findFirstOrThrow({ where: { userId } })
    const pending = await prisma.recommendation.create({
      data: {
        ...dismissed,
        id: undefined,
        status: 'ACTIVE',
        title: 'Other workout',
        history: { ...(dismissed.history as object), workoutId: 'other', newValue: 260 }
      } as any
    })

    await expect(detect('FTP', 'ride', 250, 270)).resolves.toBeNull()
    await expect(
      prisma.recommendation.findUniqueOrThrow({ where: { id: pending.id } })
    ).resolves.toMatchObject({ status: 'ACTIVE', title: 'Other workout' })
  })

  it('keeps one row per detected value when a workout is analyzed twice at once', async () => {
    const time = Array.from({ length: 1500 }, (_, second) => second)
    const analyze = async () =>
      thresholdDetectionService.detectThresholdIncreases(
        {
          ...(await prisma.workout.findUniqueOrThrow({
            where: { id: 'locks-ride-workout' },
            include: { user: true }
          })),
          streams: { time, watts: time.map(() => 300) }
        },
        { noNotify: true }
      )
    let analyzed!: Promise<unknown>
    // Holds back new rows that refer to the workout, until both have got as far as they can
    await holding(
      (tx) => tx.$queryRaw`SELECT "id" FROM "Workout" WHERE "id" = 'locks-ride-workout' FOR UPDATE`,
      async () => {
        analyzed = Promise.all([analyze(), analyze()])
        await waitForBlocked(2)
      }
    )
    await analyzed

    const rows = await prisma.metricHistory.findMany({ where: { userId } })
    expect(rows.map((row) => row.type).sort()).toEqual([
      'FTP',
      'PEAK_POWER_1M',
      'PEAK_POWER_5M',
      'PEAK_POWER_5S'
    ])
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
