import { beforeEach, describe, expect, it, vi } from 'vitest'
import { analyzeWorkoutTask } from '../../../trigger/analyze-workout'
import { runAnalyzeNutrition } from '../../../trigger/analyze-nutrition'
import { runGenerateDailyCheckin } from '../../../server/utils/services/checkin-service'
import { runWorkoutAnalysis } from '../../../server/utils/services/workoutAnalysisService'

/** One stored row per test, with the Prisma calls the analyses use on it. */
const db = vi.hoisted(() => ({ row: null as any }))
const mocks = vi.hoisted(() => ({ generate: vi.fn(), publish: vi.fn(), checkQuota: vi.fn() }))

vi.mock('../../../server/utils/plans/recovery-need', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/plans/recovery-need')>()),
  loadRecoveryState: vi.fn(async () => ({ events: [], need: null, fitness: { day: null } }))
}))
vi.mock('../../../server/utils/services/wellnessEventService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/services/wellnessEventService')>()),
  getWellnessEventOverlaysForUser: vi.fn(async () => [])
}))
vi.mock('../../../server/utils/db', () => {
  const matches = (where: any): boolean =>
    db.row !== null &&
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (key === 'OR') return value.some(matches)
      if (key === 'userId_date') return true
      if (value?.in) return value.in.includes(db.row[key])
      if (value?.gte) return db.row[key] >= value.gte && db.row[key] <= value.lte
      if (value?.equals) return JSON.stringify(value.equals) === JSON.stringify(db.row[key])
      return db.row[key] === value
    })
  const write = (where: any, data: any) => {
    if (!matches(where)) return []
    Object.assign(db.row, data)
    return [{ ...db.row }]
  }
  const empty = {
    findMany: async () => [],
    findFirst: async () => null,
    findUnique: async () => null
  }
  const row = {
    ...empty,
    findUnique: async ({ where }: any) => (matches(where) ? { ...db.row } : null),
    create: async ({ data }: any) => (db.row = { id: 'row', userId: 'user', ...data }),
    update: async ({ where, data }: any) => {
      const [updated] = write(where, data)
      if (!updated) throw Object.assign(new Error('no record'), { code: 'P2025' })
      return updated
    },
    updateMany: async ({ where, data }: any) => ({ count: write(where, data).length }),
    updateManyAndReturn: async ({ where, data }: any) => write(where, data)
  }
  const tables: any = { workout: row, nutrition: row, dailyCheckin: row }
  return { prisma: new Proxy({}, { get: (_target, table: string) => tables[table] ?? empty }) }
})
vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/gemini', () => ({
  generateStructuredAnalysis: mocks.generate,
  buildWorkoutSummary: () => ''
}))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../server/utils/activity-realtime', () => ({ publishActivityEvent: vi.fn() }))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: mocks.checkQuota }))
vi.mock('../../../server/utils/ai-user-settings', () => ({
  getUserAiSettings: async () => ({ aiModelPreference: 'flash', nutritionTrackingEnabled: true })
}))
vi.mock('../../../server/utils/date', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/date')>()),
  getUserTimezone: async () => 'UTC'
}))
vi.mock('../../../server/utils/training-stress', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../server/utils/training-stress')>()),
  getCurrentFitnessSummary: async () => ({ ctl: 0, atl: 0 }),
  calculateProjectedPMC: () => []
}))
vi.mock('../../../server/utils/repositories/workoutStreamRepository', () => ({
  attachStreamToWorkout: async (workout: any) => workout,
  attachStreamsToWorkouts: async (workouts: any[]) => workouts
}))
vi.mock('../../../server/utils/repositories/sportSettingsRepository', () => ({
  sportSettingsRepository: { getForActivityType: async () => null }
}))
vi.mock('../../../server/utils/repositories/wellnessRepository', () => ({
  wellnessRepository: { getByDate: async () => null }
}))
vi.mock('../../../server/utils/services/workout-summary-publish', () => ({
  publishWorkoutSummaryToIntervals: mocks.publish
}))
vi.mock('../../../server/utils/services/thresholdDetectionService', () => ({
  thresholdDetectionService: { detectThresholdIncreases: vi.fn() }
}))
vi.mock('../../../server/utils/services/pbDetectionService', () => ({
  pbDetectionService: { detectPBs: vi.fn() }
}))
vi.mock('../../../server/utils/workout-analysis-facts', () => ({
  buildWorkoutAnalysisFactsV2: vi.fn()
}))
vi.mock('../../../server/utils/services/workout-analysis-prompt', () => ({
  analysisSchema: {},
  buildAnalysisFactsPromptBlock: vi.fn(),
  buildAnalysisGuardrailInstructions: vi.fn(),
  buildWorkoutAnalysisData: vi.fn(),
  buildWorkoutAnalysisPrompt: vi.fn(),
  clampAnalysisScore: vi.fn(),
  getAnalysisSectionsGuidance: vi.fn(),
  getWorkoutTypeGuidance: vi.fn(),
  normalizeRunningCadence: vi.fn()
}))

const onTrigger = (number: number) =>
  ({ ctx: { attempt: { number }, run: { maxAttempts: 3 } } }) as any
const onRedis = (attemptNumber: number) => ({ attemptNumber, maxAttempts: 3 })
const unavailable = new Error('model unavailable')

beforeEach(() => {
  vi.clearAllMocks()
  mocks.generate.mockReset()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('late retry of a daily check-in', () => {
  const payload = { userId: 'user', date: '2026-03-15T00:00:00.000Z' }
  const questions = (text: string) => ({
    openingRemark: 'Hi',
    questions: [{ id: 'q1', text, reasoning: '' }]
  })

  beforeEach(() => {
    db.row = null
  })

  it('leaves the answers of a check-in that a manual run completed', async () => {
    mocks.generate.mockRejectedValueOnce(unavailable)
    await expect(runGenerateDailyCheckin(payload, onRedis(1))).rejects.toThrow(unavailable)
    expect(db.row.status).toBe('PROCESSING')

    mocks.generate.mockResolvedValueOnce(questions('Slept well?'))
    await runGenerateDailyCheckin({ ...payload, checkinId: 'row' }, onRedis(1))
    db.row.questions = [{ ...db.row.questions[0], answer: 'YES' }]
    const answered = structuredClone(db.row)

    mocks.generate.mockResolvedValueOnce(questions('Other question?'))
    await expect(runGenerateDailyCheckin(payload, onRedis(2))).resolves.toMatchObject({
      reason: 'SUPERSEDED'
    })
    expect(db.row).toEqual(answered)
    expect(mocks.generate).toHaveBeenCalledTimes(2)
  })

  it('drops its result when the check-in is answered while the model runs', async () => {
    db.row = { id: 'row', userId: 'user', status: 'PROCESSING', questions: [] }
    const answered = [{ id: 'q1', text: 'Slept well?', reasoning: '', answer: 'YES' }]
    mocks.generate.mockImplementationOnce(async () => {
      Object.assign(db.row, { status: 'COMPLETED', questions: answered })
      return questions('Other question?')
    })

    await runGenerateDailyCheckin(payload, onRedis(2))

    expect(db.row.questions).toEqual(answered)
  })

  it.each([false, true])(
    'claims a recovered row only if answers are unchanged (edited: %s)',
    async (edited) => {
      const old = questions('Rested?').questions
      const job = {
        ...payload,
        checkinId: 'row',
        force: true,
        expectedQuestions: old,
        expectedUpdatedAt: '2026-03-15T10:00:00Z'
      }
      db.row = {
        id: 'row',
        userId: 'user',
        status: 'COMPLETED',
        updatedAt: new Date('2026-03-15T10:02Z'),
        questions: edited ? [{ ...old[0], answer: 'YES' }] : old
      }
      mocks.generate.mockResolvedValueOnce(questions('New question?'))
      await runGenerateDailyCheckin(job, onRedis(1))
      expect(mocks.generate).toHaveBeenCalledTimes(edited ? 0 : 1)
      if (edited) expect(db.row.questions[0].answer).toBe('YES')
      else expect(db.row.questions[0].text).toBe('New question?')
    }
  )

  it('stores a slow regeneration that a read had put back to its old questions', async () => {
    const old = questions('Old question?').questions
    db.row = { id: 'row', userId: 'user', status: 'COMPLETED', questions: old }
    mocks.generate.mockImplementationOnce(async () => {
      db.row.status = 'COMPLETED'
      return questions('New question?')
    })

    await runGenerateDailyCheckin({ ...payload, checkinId: 'row' }, onRedis(1))

    expect(db.row.questions[0].text).toBe('New question?')
  })

  it('is FAILED only after the last attempt', async () => {
    mocks.generate.mockRejectedValue(unavailable)
    const statuses: string[] = []
    for (const attempt of [1, 2, 3]) {
      await expect(runGenerateDailyCheckin(payload, onRedis(attempt))).rejects.toThrow(unavailable)
      statuses.push(db.row.status)
    }

    expect(statuses).toEqual(['PROCESSING', 'PROCESSING', 'FAILED'])
  })
})

const analyses: [string, string, (context: any) => Promise<any>, (n: number) => any][] = [
  [
    'workout (task)',
    'Workout not found',
    (context) => (analyzeWorkoutTask as any).run({ workoutId: 'row' }, context),
    onTrigger
  ],
  [
    'workout (service)',
    'Workout not found',
    (context) => runWorkoutAnalysis({ workoutId: 'row' }, context),
    onRedis
  ],
  [
    'nutrition',
    'Nutrition record not found',
    (context) => runAnalyzeNutrition({ nutritionId: 'row' }, context),
    onRedis
  ]
]

vi.mock('@trigger.dev/sdk/v3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@trigger.dev/sdk/v3')>()),
  logger: { log: vi.fn(), warn: vi.fn(), error: vi.fn() },
  task: (definition: any) => definition
}))

describe.each(analyses)('late retry of an analysis: %s', (name, notFound, run, at) => {
  const analysis = (title: string) => ({ title, executive_summary: title, scores: {} })

  beforeEach(() => {
    db.row = {
      id: 'row',
      userId: 'user',
      date: new Date('2026-03-15T00:00:00Z'),
      durationSec: 3600,
      calories: 2000,
      aiAnalysisStatus: 'PENDING'
    }
  })

  it('leaves the result of a manual run and does not analyse or publish again', async () => {
    mocks.generate.mockRejectedValueOnce(unavailable)
    await expect(run(at(1))).rejects.toThrow(unavailable)
    expect(db.row.aiAnalysisStatus).toBe('PROCESSING')

    db.row.aiAnalysisStatus = 'PENDING'
    mocks.generate.mockResolvedValueOnce(analysis('Manual'))
    await run(at(1))
    expect(db.row.aiAnalysisStatus).toBe('COMPLETED')
    const completed = structuredClone(db.row)
    const published = mocks.publish.mock.calls.length
    expect(published).toBe(name === 'nutrition' ? 0 : 1)

    await expect(run(at(2))).resolves.toMatchObject({ reason: 'SUPERSEDED' })

    expect(db.row).toEqual(completed)
    expect(mocks.generate).toHaveBeenCalledTimes(2)
    expect(mocks.publish).toHaveBeenCalledTimes(published)
  })

  it('runs one of two queued jobs', async () => {
    mocks.generate.mockResolvedValue(analysis('First'))

    // The second job starts once while the first one works and once after it
    mocks.generate.mockImplementationOnce(async () => {
      await expect(run(at(1))).resolves.toMatchObject({ reason: 'SUPERSEDED' })
      expect(db.row.aiAnalysisStatus).toBe('PROCESSING')
      return analysis('First')
    })
    await expect(run(at(1))).resolves.toMatchObject({
      success: true,
      [name === 'nutrition' ? 'nutritionId' : 'workoutId']: 'row'
    })
    await expect(run(at(1))).resolves.toMatchObject({ reason: 'SUPERSEDED' })

    expect(mocks.generate).toHaveBeenCalledTimes(1)
    expect(db.row.aiAnalysisStatus).toBe('COMPLETED')
  })

  it.skipIf(name === 'nutrition').each(['NOT_STARTED', 'QUOTA_EXCEEDED'])(
    'still answers the athlete after an older automatic job ended without an analysis: %s',
    async (status) => {
      db.row.aiAnalysisStatus = status
      mocks.generate.mockResolvedValueOnce(analysis('Asked for'))

      await run(at(1))

      expect(db.row.aiAnalysisStatus).toBe('COMPLETED')
    }
  )

  it.skipIf(name === 'nutrition')('does not start after the athlete cancelled it', async () => {
    db.row.aiAnalysisStatus = 'FAILED'

    await expect(run(at(1))).resolves.toMatchObject({ reason: 'SUPERSEDED' })

    expect(mocks.generate).not.toHaveBeenCalled()
  })

  it('continues a job whose worker died', async () => {
    db.row.aiAnalysisStatus = 'PROCESSING'
    mocks.generate.mockResolvedValueOnce(analysis('Restarted'))
    const context = at(1)
    Object.assign(context.ctx?.attempt ?? context, { isRestart: true })

    await run(context)

    expect(db.row.aiAnalysisStatus).toBe('COMPLETED')
  })

  it.each(['PENDING', 'COMPLETED'])('drops its result once the row is %s', async (status) => {
    db.row.aiAnalysisStatus = 'PROCESSING'
    mocks.generate.mockImplementationOnce(async () => {
      Object.assign(db.row, { aiAnalysisStatus: status, aiAnalysis: 'newer' })
      return analysis('Late')
    })

    await run(at(2))

    expect(db.row).toMatchObject({ aiAnalysisStatus: status, aiAnalysis: 'newer' })
    expect(mocks.publish).not.toHaveBeenCalled()
  })

  it.skipIf(name === 'nutrition')('keeps but does not announce an outdated answer', async () => {
    mocks.generate.mockImplementationOnce(async () => {
      db.row.plannedWorkoutId = 'other-plan'
      return analysis('Before the change')
    })
    db.row.plannedWorkoutId = 'plan'

    await expect(run(at(1))).resolves.toMatchObject({ outdated: true, skipped: true })

    expect(db.row).toMatchObject({ aiAnalysisStatus: 'OUTDATED', overallScore: null })
    expect(db.row.aiAnalysisJson.title).toBe('Before the change')
    expect(mocks.publish).not.toHaveBeenCalled()
  })

  it('is FAILED after the last attempt', async () => {
    db.row.aiAnalysisStatus = 'PROCESSING'
    mocks.generate.mockRejectedValueOnce(unavailable)

    await expect(run(at(3))).rejects.toThrow(unavailable)

    expect(db.row.aiAnalysisStatus).toBe('FAILED')
  })

  it('aborts without another attempt when the row is gone', async () => {
    db.row = null

    await expect(run(at(1))).rejects.toMatchObject({
      name: 'AbortTaskRunError',
      message: notFound
    })
  })
})
