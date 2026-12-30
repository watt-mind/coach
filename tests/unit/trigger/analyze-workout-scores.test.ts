import { beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeWorkoutTask } from '../../../trigger/analyze-workout'
import { runWorkoutAnalysis } from '../../../server/utils/services/workoutAnalysisService'
import { queueWorkoutInsightEmail } from '../../../server/utils/workout-insight-email'

// No body measurements: the profile weight is the current one
vi.mock('../../../server/utils/repositories/bodyMeasurementRepository', () => ({
  bodyMeasurementRepository: { getLatestForMetric: async () => null }
}))

const FTP = 250
const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  save: vi.fn(),
  checkQuota: vi.fn(),
  findUser: vi.fn(),
  findEvents: vi.fn(async (): Promise<object[]> => []),
  workout: null as any
}))

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../trigger/queues', () => ({ userAnalysisQueue: {} }))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (config: any) => config,
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  AbortTaskRunError: Error
}))
vi.mock('../../../server/utils/plans/recovery-need', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/plans/recovery-need')>()),
  loadRecoveryState: vi.fn(async () => ({ events: [], need: null, fitness: { day: null } }))
}))
vi.mock('../../../server/utils/services/wellnessEventService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/services/wellnessEventService')>()),
  getWellnessEventOverlaysForUser: vi.fn(async () => [])
}))
vi.mock('../../../server/utils/db', () => {
  const table = { findUnique: async () => null, findMany: async () => [] }
  return {
    prisma: {
      workout: { findUnique: async () => mocks.workout },
      user: { findUnique: mocks.findUser },
      planAdherence: table,
      emailPreference: table,
      athleteJourneyEvent: { findMany: mocks.findEvents }
    }
  }
})
vi.mock('../../../server/utils/gemini', () => ({
  GEMINI_REQUEST_TIMEOUT_MS: 240_000,
  generateStructuredAnalysis: mocks.generate
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: async (workout: any) => workout
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: { updateStatus: vi.fn(), updateAnalysis: mocks.save }
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => ({ ftp: FTP }) }
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: async () => ({ aiModelPreference: 'flash', aiPersona: 'Supportive' })
}))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: mocks.checkQuota }))
vi.mock('../../../server/utils/services/workout-summary-publish', () => ({
  publishWorkoutSummaryToIntervals: async () => ({ published: false })
}))
vi.mock('../../../server/utils/workout-insight-email', () => ({
  queueWorkoutInsightEmail: vi.fn()
}))
vi.mock('../../../server/utils/notifications', () => ({ createUserNotification: vi.fn() }))
vi.mock('../../../server/utils/services/thresholdDetectionService', () => ({
  thresholdDetectionService: { detectThresholdIncreases: vi.fn() }
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectPBs: vi.fn() }
}))

/** `reps` x 4 min at 110% of FTP, of which the first `hits` were done at that power. */
function ride(hits: number, reps: number, overrides: Record<string, unknown> = {}) {
  const step = (type: string, durationSeconds: number, percent: number) => ({
    type,
    durationSeconds,
    power: { value: percent, units: '%' }
  })
  const steps = [
    step('Warmup', 600, 50),
    { reps, steps: [step('Active', 240, 110), step('Rest', 180, 50)] },
    step('Cooldown', 600, 45)
  ]
  const lap = (seconds: number, percent: number, type = 'WORK') => ({
    type,
    moving_time: seconds,
    average_watts: (percent / 100) * FTP,
    intensity: percent
  })
  const durationSec = 1200 + reps * 420
  return {
    id: 'workout',
    userId: 'user',
    title: 'Session',
    type: 'Ride',
    date: new Date('2026-03-15T00:00:00Z'),
    durationSec,
    averageWatts: 180,
    streams: null,
    rawJson: {
      icu_intervals: [
        lap(600, 50),
        ...Array.from({ length: reps }, (_, rep) => [
          lap(240, rep < hits ? 110 : 92),
          lap(180, 50, 'RECOVERY')
        ]).flat(),
        lap(600, 45)
      ]
    },
    plannedWorkout: { durationSec, structuredWorkout: { steps } },
    ...overrides
  }
}

const answer = (execution: number, text = `Because of ${execution}`) => ({
  title: 'Analysis',
  executive_summary: text,
  sections: [],
  scores: { overall: 6, execution, execution_explanation: text }
})

const entryPoints: Array<[string, () => Promise<any>]> = [
  ['task', () => (analyzeWorkoutTask as any).run({ workoutId: 'workout' }, undefined)],
  ['service', () => runWorkoutAnalysis({ workoutId: 'workout' })]
]

describe.each(entryPoints)('execution score against the interval hit rate: %s', (_name, run) => {
  const stored = () => {
    const call = mocks.save.mock.calls.find(([, , data]) => data.aiAnalysisStatus === 'COMPLETED')
    return call![2]
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.generate.mockReset()
    mocks.save.mockResolvedValue(true)
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it.each([
    { rate: '100%', hits: 5, first: 2, second: 8 },
    { rate: '40%', hits: 2, first: 9, second: 4 }
  ])('asks once more when a hit rate of $rate contradicts $first', async (row) => {
    const { rate, hits, first, second } = row
    mocks.workout = ride(hits, 5)
    mocks.generate.mockResolvedValueOnce(answer(first)).mockResolvedValueOnce(answer(second))

    await run()

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    const [firstCall, secondCall] = mocks.generate.mock.calls
    expect(secondCall![0]).toContain(firstCall![0])
    expect(secondCall![0]).toContain(`${first}/10`)
    expect(secondCall![0]).toContain(`hit ${rate}`)
    // One analysis is one use of the athlete's quota
    expect(mocks.checkQuota).toHaveBeenCalledTimes(1)
    expect(firstCall![3].counted).toBeUndefined()
    expect(secondCall![3]).toMatchObject({ operation: 'workout_analysis', counted: false })
    expect(secondCall![3].timeoutMs).toBeLessThanOrEqual(240_000)
    // Text and score come from the same answer
    expect(stored()).toMatchObject({
      executionScore: second,
      executionConsistencyExplanation: `Because of ${second}`,
      aiAnalysisJson: answer(second)
    })
    expect(stored().aiAnalysis).toContain(`Because of ${second}`)
  })

  it('names a logged illness as such, not as fatigue', async () => {
    mocks.workout = ride(9, 10)
    mocks.findEvents.mockResolvedValueOnce([
      {
        timestamp: new Date('2026-03-14T08:00:00Z'),
        eventType: 'WELLNESS_CHECK',
        category: 'FATIGUE',
        severity: 8,
        description: null
      }
    ])
    mocks.generate.mockResolvedValueOnce(answer(8))

    await run()

    expect(mocks.generate.mock.calls[0]![0]).toContain('2026-03-14 | illness | severity 8/10')
  })

  it('stores a score that fits without another request', async () => {
    mocks.workout = ride(9, 10)
    mocks.generate.mockResolvedValueOnce(answer(8))

    await run()

    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(stored()).toMatchObject({ executionScore: 8, aiAnalysisJson: answer(8) })
  })

  it('moves the score to the nearest one that fits when the second answer does not', async () => {
    mocks.workout = ride(5, 5)
    mocks.generate
      .mockResolvedValueOnce(answer(2))
      .mockResolvedValueOnce(answer(3, 'I give it 3/10. You did 3/10 climbs in 3 minutes.'))

    await run()

    expect(mocks.generate).toHaveBeenCalledTimes(2)
    const text = 'I give it 5/10. You did 3/10 climbs in 3 minutes.'
    expect(stored()).toMatchObject({ executionScore: 5, executionConsistencyExplanation: text })
    expect(stored().aiAnalysisJson.scores).toMatchObject({
      overall: 6,
      execution: 5,
      execution_explanation: text
    })
  })

  it('corrects the first answer when the second request fails', async () => {
    mocks.workout = ride(2, 5)
    mocks.generate
      .mockResolvedValueOnce(answer(9))
      .mockRejectedValueOnce(new Error('model unavailable'))

    await run()

    expect(stored().executionScore).toBe(7)
  })

  it.each([
    ['there is no plan', () => ride(5, 5, { plannedWorkout: null })],
    ['there are only two planned intervals', () => ride(2, 2)],
    [
      'the power is estimated',
      () => {
        const workout = ride(5, 5)
        return { ...workout, rawJson: { ...workout.rawJson, device_watts: false } }
      }
    ]
  ])('does not check the score when %s', async (_reason, workout) => {
    mocks.workout = workout()
    mocks.generate.mockResolvedValueOnce(answer(2))

    await run()

    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(stored().executionScore).toBe(2)
  })
})

describe.each([
  [
    'task',
    () => (analyzeWorkoutTask as any).run({ workoutId: 'workout', source: 'AUTOMATIC' }, undefined)
  ],
  ['service', () => runWorkoutAnalysis({ workoutId: 'workout', source: 'AUTOMATIC' })]
])('analysis email without a stored email preference: %s', (_name, run) => {
  it('leaves the decision to the email helper', async () => {
    vi.clearAllMocks()
    mocks.save.mockResolvedValue(true)
    mocks.findUser.mockResolvedValue({ aiAutoAnalyzeWorkouts: true, aiConsentGranted: true })
    mocks.generate.mockReset().mockResolvedValue(answer(8))
    mocks.workout = ride(5, 5)

    await run()

    expect(queueWorkoutInsightEmail).toHaveBeenCalledWith(
      expect.objectContaining({ workoutId: 'workout', triggerType: 'on-analysis-ready' })
    )
  })
})
