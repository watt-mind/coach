import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '../../server/utils/db'
import { buildWahooSummaryUpdate } from '../../server/utils/wahoo-identity'
import { fetchHevyWorkouts } from '../../server/utils/hevy'
import { fetchAllLiftosaurHistory } from '../../server/utils/liftosaur'
import { GarminService } from '../../server/utils/services/garminService'
import { processWahooWebhookEvent } from '../../server/utils/services/wahooService'
import { saveWorkoutAnalysis } from '../../server/utils/workout-analysis-result'
import { ingestHevyTask } from '../../trigger/ingest-hevy'
import { ingestLiftosaurTask } from '../../trigger/ingest-liftosaur'

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  task: (definition: unknown) => definition,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() }
}))
vi.mock('../../trigger/init', () => ({}))
vi.mock('../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../server/utils/workout-insight-email', () => ({ queueWorkoutInsightEmail: vi.fn() }))
vi.mock('../../server/utils/hevy', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchHevyWorkouts: vi.fn(),
  fetchHevyExerciseTemplate: vi.fn(async () => ({ title: 'Squat', type: 'weight_reps' }))
}))
vi.mock('../../server/utils/liftosaur', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchAllLiftosaurHistory: vi.fn()
}))

const userId = 'import-analysis-user'
const clear = () => prisma.user.deleteMany({ where: { id: userId } })
const payload = { userId, startDate: '2026-03-01', endDate: '2026-03-11' }

const importers: Record<string, (isCorrected: boolean) => Promise<unknown>> = {
  async wahoo(isCorrected) {
    vi.stubEnv('WAHOO_WEBHOOK_KEY', 'key')
    await processWahooWebhookEvent({
      event_type: 'workout_summary',
      webhook_token: 'key',
      user: { id: 'import-analysis' },
      workout_summary: {
        id: 1,
        duration_active_accum: isCorrected ? '1800' : '3600',
        workout: { id: 99, name: 'Ride', starts: '2026-03-10T10:00:00.000Z', minutes: 60 }
      }
    })
  },
  async garmin(isCorrected) {
    const workout =
      (await prisma.workout.findFirst({ where: { userId } })) ??
      (await prisma.workout.create({
        data: {
          userId,
          source: 'garmin',
          externalId: 'g',
          type: 'Ride',
          title: 'Ride',
          date: new Date('2026-03-10T10:00:00Z'),
          durationSec: 3600
        }
      }))
    const session = {
      sport: 'cycling',
      start_time: '2026-03-10T10:00:00Z',
      total_timer_time: 3600,
      avg_power: isCorrected ? 250 : 150
    }
    const file = { sessions: [session], records: [], laps: [], events: [] } as any
    await GarminService.storeFitData(userId, workout.id, 'g', file, null)
  },
  async hevy(isCorrected) {
    vi.mocked(fetchHevyWorkouts).mockResolvedValue({
      page_count: 1,
      workouts: [
        {
          id: 'h',
          title: 'Legs',
          description: '',
          start_time: '2026-03-10T10:00:00Z',
          end_time: '2026-03-10T11:00:00Z',
          exercises: [
            {
              index: 0,
              title: 'Squat',
              notes: '',
              exercise_template_id: 'import-analysis-squat',
              sets: [{ index: 0, type: 'normal', weight_kg: isCorrected ? 100 : 60, reps: 8 }]
            }
          ]
        }
      ]
    } as any)
    await (ingestHevyTask as any).run(payload)
  },
  async liftosaur(isCorrected) {
    vi.mocked(fetchAllLiftosaurHistory).mockResolvedValue([
      {
        id: 1,
        text: `2026-03-10T10:00:00Z / duration: 45m / exercises: {\nSquat / 3x5 ${isCorrected ? 100 : 60}kg\n}`
      }
    ] as any)
    await (ingestLiftosaurTask as any).run(payload)
  }
}

describe('an analysis after another import of its workout (CW-1482)', () => {
  beforeEach(async () => {
    await clear()
    await prisma.user.create({
      data: {
        id: userId,
        email: 'import-analysis@example.test',
        integrations: {
          create: ['wahoo', 'hevy', 'liftosaur'].map((provider) => ({
            provider,
            accessToken: 'token',
            externalUserId: 'import-analysis',
            ingestWorkouts: true
          }))
        }
      }
    })
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await clear()
    await prisma.$disconnect()
  })

  it.each(Object.keys(importers))('is outdated only by corrected values from %s', async (name) => {
    const status = async () =>
      (await prisma.workout.findFirstOrThrow({ where: { userId } })).aiAnalysisStatus
    await importers[name]!(false)
    await prisma.workout.updateMany({
      where: { userId },
      data: { aiAnalysis: 'Good', aiAnalysisStatus: 'COMPLETED' }
    })

    await importers[name]!(false)
    expect(await status()).toBe('COMPLETED')

    await importers[name]!(true)
    expect(await status()).toBe('OUTDATED')
  })

  it.each(['hevy', 'liftosaur'])('takes corrected sets from %s off a running one', async (name) => {
    await importers[name]!(false)
    const read = await prisma.workout.findFirstOrThrow({ where: { userId } })
    const { id } = read
    await prisma.workout.update({ where: { id }, data: { aiAnalysisStatus: 'PROCESSING' } })
    await importers[name]!(true)
    expect(await saveWorkoutAnalysis(read, new Date(), { aiAnalysis: '60 kg' })).toBe('OUTDATED')
  })

  it.each([
    ['the same load again', '60', undefined],
    ['a corrected load', '95', 95]
  ])('gets %s from a Wahoo summary beside the load of its file', async (_name, sent, tss) => {
    const summary = (load: string) => ({ workout_summary: { power_bike_tss_last: load } })
    const stored = { fitFile: { id: 'f' }, tss: 82, rawJson: summary('60') }
    const normalized = { externalId: 'x', tss: Number(sent), rawJson: summary(sent) }
    expect((await buildWahooSummaryUpdate(userId, normalized, stored)).tss).toBe(tss)
  })
})
