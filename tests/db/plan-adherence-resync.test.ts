import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { generateStructuredAnalysis } from '../../server/utils/gemini'
import { discardPlanAdherence } from '../../server/utils/outdated-adherence'
import { fetchRouvyActivities, fetchRouvyActivityFitFile } from '../../server/utils/rouvy'
import { ingestRouvyFitFile } from '../../server/utils/services/rouvyService'
import { analyzePlanAdherenceTask } from '../../trigger/analyze-plan-adherence'
import { ingestRouvyTask } from '../../trigger/ingest-rouvy'

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  task: (definition: unknown) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../trigger/init', () => ({}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../server/utils/workout-insight-email', () => ({ queueWorkoutInsightEmail: vi.fn() }))
vi.mock('../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../server/utils/gemini', () => ({ generateStructuredAnalysis: vi.fn() }))
vi.mock('../../server/utils/rouvy', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchRouvyActivities: vi.fn(),
  fetchRouvyActivityFitFile: vi.fn()
}))
vi.mock('../../server/utils/fit', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  parseFitFile: vi.fn(async (file: Buffer) => ({
    sessions: [
      {
        sport: 'cycling',
        start_time: '2026-03-10T08:00:00Z',
        total_timer_time: Number(file.toString()),
        total_distance: 30000
      }
    ],
    laps: [],
    events: [],
    records: []
  }))
}))

const userId = 'adherence-resync-user'
const planId = 'adherence-resync-plan'

const activity = (movingTimeSeconds: number) => {
  const range = { avg: 100, max: 150 }
  return {
    activityId: 'adherence-resync',
    activityTitle: 'Ride',
    activityType: 'RIDE',
    startDateUTC: '2026-03-10T08:00:00Z',
    movingTimeSeconds,
    distanceMeters: 30000,
    elevationGainMeters: 100,
    normalizedPowerWatts: 110,
    aggregates: {
      powerWatts: range,
      heartRateBPM: range,
      cadenceRPM: range,
      speedMetersPerSecond: range
    }
  } as any
}
const storedWorkout = () => prisma.workout.findFirstOrThrow({ where: { userId } })
const adherences = () => prisma.planAdherence.count({ where: { workout: { userId } } })

async function sync(movingTimeSeconds: number) {
  vi.mocked(fetchRouvyActivities).mockResolvedValue([activity(movingTimeSeconds)])
  await (ingestRouvyTask as any).run({ userId, startDate: '2026-03-01', endDate: '2026-03-11' })
}

// The file counts the two minutes without pedalling that the summary leaves out.
async function enrich(seconds = 3600) {
  vi.mocked(fetchRouvyActivityFitFile).mockResolvedValue(Buffer.from(String(seconds)) as any)
  const { id } = await storedWorkout()
  await ingestRouvyFitFile({ userId, workoutId: id, activityId: 'adherence-resync' })
}

beforeEach(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.user.create({
    data: {
      id: userId,
      email: 'adherence-resync@example.test',
      integrations: { create: { provider: 'rouvy', accessToken: 'token', ingestWorkouts: true } },
      plannedWorkouts: {
        create: {
          id: planId,
          externalId: 'local-1',
          date: new Date('2026-03-10T00:00:00Z'),
          title: 'Ride',
          type: 'Ride'
        }
      }
    }
  })
  await sync(3480)
  await enrich()
  const { id } = await storedWorkout()
  await prisma.workout.update({ where: { id }, data: { plannedWorkoutId: planId } })
  await prisma.planAdherence.create({
    data: { workoutId: id, plannedWorkoutId: planId, analysisStatus: 'COMPLETED', overallScore: 90 }
  })
})

afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: userId } })
  await prisma.$disconnect()
})

describe('the comparison with the plan (CW-1340)', () => {
  it('stays when a sync brings the same summary and the same file again', async () => {
    await sync(3480)
    await enrich()

    expect((await storedWorkout()).durationSec).toBe(3600)
    expect(await adherences()).toBe(1)
  })

  it('goes when the provider sends a corrected file', async () => {
    await sync(1800)
    const { id } = await storedWorkout()
    await prisma.workout.update({
      where: { id },
      data: { aiAnalysis: 'An hour', aiAnalysisStatus: 'COMPLETED' }
    })
    await enrich(2400)

    expect(await adherences()).toBe(0)
    expect((await storedWorkout()).aiAnalysisStatus).toBe('OUTDATED')
  })

  it('does not count as completed when it was discarded during the analysis', async () => {
    const { id } = await storedWorkout()
    vi.mocked(generateStructuredAnalysis).mockImplementationOnce(async () => {
      await discardPlanAdherence(id)
      return { summary: 'old values', overallScore: 96 } as any
    })

    await expect(
      (analyzePlanAdherenceTask as any).run({ workoutId: id, plannedWorkoutId: planId })
    ).rejects.toThrow('changed during the analysis')
    expect(await adherences()).toBe(0)
  })

  it('asks the model once when the comparison is requested twice at once', async () => {
    const { id } = await storedWorkout()
    vi.mocked(generateStructuredAnalysis).mockClear()
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({
      summary: 'ok',
      overallScore: 80
    } as any)
    const payload = {
      workoutId: id,
      plannedWorkoutId: planId,
      requestedAt: new Date().toISOString()
    }

    await Promise.all([
      (analyzePlanAdherenceTask as any).run(payload),
      (analyzePlanAdherenceTask as any).run(payload)
    ])

    expect(generateStructuredAnalysis).toHaveBeenCalledOnce()
    expect(await adherences()).toBe(1)
  })

  it('leaves the comparison of a later request alone when an earlier one retries (CW-1476)', async () => {
    const { id } = await storedWorkout()
    const answer = vi.mocked(generateStructuredAnalysis)
    answer.mockReset()
    answer.mockRejectedValueOnce(new Error('model unavailable'))
    const attempt = (requestedAt: string, number: number) =>
      (analyzePlanAdherenceTask as any).run(
        { workoutId: id, plannedWorkoutId: planId, requestedAt },
        { ctx: { attempt: { number }, run: { maxAttempts: 3 } } }
      )
    const earlier = new Date(Date.now() - 1000).toISOString()
    await expect(attempt(earlier, 1)).rejects.toThrow('model unavailable')
    const stored = () => prisma.planAdherence.findUniqueOrThrow({ where: { workoutId: id } })
    expect(await stored()).toMatchObject({ analysisStatus: 'PROCESSING' })

    // An edit of the plan discards the record.
    await prisma.planAdherence.delete({ where: { workoutId: id } })
    answer.mockImplementationOnce(async () => {
      expect(await attempt(earlier, 2)).toMatchObject({ reason: 'SUPERSEDED' })
      return { summary: 'later', overallScore: 80 } as any
    })
    expect(await attempt(new Date().toISOString(), 1)).toMatchObject({ success: true })

    expect(answer).toHaveBeenCalledTimes(2)
    expect(await stored()).toMatchObject({ analysisStatus: 'COMPLETED', summary: 'later' })
  })

  it('goes on with its own record on a retry (CW-1476)', async () => {
    const { id } = await storedWorkout()
    const answer = vi.mocked(generateStructuredAnalysis)
    answer.mockReset()
    answer.mockRejectedValueOnce(new Error('model unavailable'))
    answer.mockResolvedValueOnce({ summary: 'ok', overallScore: 80 } as any)
    const payload = {
      workoutId: id,
      plannedWorkoutId: planId,
      requestedAt: new Date().toISOString()
    }
    const attempt = (number: number) =>
      (analyzePlanAdherenceTask as any).run(payload, {
        ctx: { attempt: { number }, run: { maxAttempts: 3 } }
      })
    await expect(attempt(1)).rejects.toThrow('model unavailable')
    expect(await attempt(2)).toMatchObject({ success: true })
    expect(await prisma.planAdherence.findUnique({ where: { workoutId: id } })).toMatchObject({
      analysisStatus: 'COMPLETED'
    })
  })
})
