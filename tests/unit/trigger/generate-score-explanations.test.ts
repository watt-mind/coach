import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateScoreExplanationsTask } from '../../../trigger/generate-score-explanations'
import { prisma } from '../../../server/utils/db'
import { workoutRepository } from '../../../server/utils/repositories/workoutRepository'
import { nutritionRepository } from '../../../server/utils/repositories/nutritionRepository'
import { generateStructuredAnalysis } from '../../../server/utils/gemini'
import { dispatchTask } from '../../../server/utils/task-dispatcher'
import {
  executeRegisteredTask,
  registerCanonicalTaskHandler
} from '../../../server/utils/task-registry'

vi.mock('../../../trigger/init', () => ({}))
vi.mock('@trigger.dev/sdk/v3', () => ({
  task: (definition: any) => definition,
  queue: (definition: any) => definition,
  logger: { log: vi.fn(), error: vi.fn(), warn: vi.fn() }
}))
vi.mock('../../../server/utils/db', () => ({
  prisma: {
    userNutritionSettings: { findUnique: vi.fn(async () => null) },
    user: { findUnique: vi.fn().mockResolvedValue({ language: 'English' }) },
    scoreTrendExplanation: {
      upsert: vi.fn(),
      count: vi.fn(),
      updateMany: vi.fn(),
      findMany: vi.fn().mockResolvedValue([])
    }
  }
}))
vi.mock('../../../server/utils/repositories/workoutRepository', () => ({
  workoutRepository: {
    getForUser: vi
      .fn()
      .mockResolvedValue([{ date: new Date('2026-12-20'), durationSec: 3600, overallScore: 7 }])
  }
}))
vi.mock('../../../server/utils/repositories/nutritionRepository', () => ({
  nutritionRepository: {
    getForUser: vi.fn().mockResolvedValue([{ date: new Date('2026-12-20'), overallScore: 7 }])
  }
}))
vi.mock('../../../server/utils/gemini', () => ({ generateStructuredAnalysis: vi.fn() }))
vi.mock('../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../server/utils/date', () => ({
  getUserTimezone: vi.fn().mockResolvedValue('UTC'),
  getStartOfDaysAgoUTC: () => new Date('2026-12-01'),
  getEndOfDayUTC: () => new Date('2026-12-26T23:59:59.999Z'),
  getUserLocalDate: () => new Date('2026-12-01'),
  formatDateUTC: () => '2026-12-20',
  formatUserDate: () => '2026-12-20'
}))

describe('generate-score-explanations (CW-850)', () => {
  const deadline = () => new DOMException('exceeded its time limit', 'TimeoutError')
  let controller: AbortController

  // As the worker does it: the handler reads the run from `ctx` and the signal from the registry.
  const run = (payload: { userId?: string; force?: boolean; requestedAt?: string } = {}) => {
    registerCanonicalTaskHandler('generate-score-explanations', (p, context) =>
      (generateScoreExplanationsTask as any).run(p, { ctx: { run: { id: context?.runId } } })
    )
    return executeRegisteredTask(
      'generate-score-explanations',
      { userId: 'user-1', force: true, ...payload },
      { runId: 'run-1', signal: controller.signal }
    )
  }

  beforeEach(() => {
    vi.mocked(dispatchTask).mockReset()
    vi.mocked(generateStructuredAnalysis).mockReset().mockResolvedValue({})
    vi.mocked(prisma.user.findUnique).mockClear()
    vi.mocked(prisma.scoreTrendExplanation.findMany).mockReset().mockResolvedValue([])
    vi.mocked(prisma.scoreTrendExplanation.upsert).mockReset()
    vi.mocked(nutritionRepository.getForUser).mockClear()
    vi.mocked(workoutRepository.getForUser).mockClear()
    controller = new AbortController()
  })

  it.each([
    ['nutrition', 2],
    ['workout', 6]
  ])('starts nothing more after the deadline in a %s period', async (_name, failingCall) => {
    let calls = 0
    vi.mocked(generateStructuredAnalysis).mockImplementation(async () => {
      if (++calls === failingCall) controller.abort(deadline())
      controller.signal.throwIfAborted()
      return {}
    })

    await expect(run()).rejects.toThrow('exceeded its time limit')

    expect(calls).toBe(failingCall)
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('goes on after another failure and starts the recommendations once per run', async () => {
    vi.mocked(generateStructuredAnalysis).mockRejectedValueOnce(new Error('bad answer'))

    await expect(run()).resolves.toMatchObject({ success: false })
    await run()

    expect(generateStructuredAnalysis).toHaveBeenCalledTimes(16)
    const ids = vi.mocked(dispatchTask).mock.calls.map(([, , options]) => options?.id)
    expect(ids).toEqual(['score-explanations:run-1', 'score-explanations:run-1'])
  })

  it('shows the model logged days, not the targets of planned ones', async () => {
    const day = (date: string, rest = {}) => ({ date: new Date(date), ...rest })
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([
      ...Array.from({ length: 15 }, () => day('2026-12-20', { calories: 0, waterMl: 0 })),
      day('2026-12-19', { overallScore: 7, carbs: 100, protein: 25 })
    ] as any)

    await run()

    expect(vi.mocked(nutritionRepository.getForUser).mock.calls[0]![1]).toMatchObject({
      endDate: new Date('2026-12-01')
    })
    const prompt = vi.mocked(generateStructuredAnalysis).mock.calls[0]![0]
    expect(prompt.match(/kcal \(P:/g)).toHaveLength(1)
    expect(prompt).toContain('N/A kcal (P:20% C:80% F:N/A) Water: N/A')
  })

  it('reads no workout of a later day, as the trend chart does', async () => {
    await run()

    expect(vi.mocked(workoutRepository.getForUser).mock.calls[0]![1]).toMatchObject({
      endDate: new Date('2026-12-26T23:59:59.999Z')
    })
  })

  it('expires explanations of a changed score and of a period left without one', async () => {
    const row = (type: string, score: number) => ({ type, period: 7, metric: 'overall', score })
    vi.mocked(prisma.scoreTrendExplanation.findMany).mockResolvedValue([
      row('workout', 9),
      row('nutrition', 7)
    ] as any)
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([])

    await run({ force: false })

    expect(prisma.scoreTrendExplanation.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId: 'user-1',
        OR: [
          { type: 'nutrition', period: 7, metric: 'overall' },
          { type: 'workout', period: 7, metric: 'overall' }
        ]
      },
      data: { expiresAt: expect.any(Date) }
    })
  })

  it('expires what it saved when the language changed while it was written', async () => {
    vi.mocked(generateStructuredAnalysis).mockResolvedValue({ overall: {} })
    vi.mocked(prisma.scoreTrendExplanation.updateMany).mockClear()

    await run()

    expect(prisma.scoreTrendExplanation.updateMany).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        type: 'workout',
        period: 7,
        user: { language: { not: 'English' } }
      },
      data: { expiresAt: expect.any(Date) }
    })
  })

  it('passes the original request time to the follow-up batch', async () => {
    const requestedAt = '2026-12-20T08:03:00.000Z'
    await run({ requestedAt })
    expect(vi.mocked(dispatchTask).mock.calls[0]![1]).toMatchObject({
      requestedAt,
      isFollowUp: true
    })
  })

  it('takes one unit for a run, however many batches it generates (CW-1246)', async () => {
    vi.mocked(generateStructuredAnalysis).mockImplementation(
      async (_prompt, _schema, _model, tracking) => {
        await tracking?.onUsageLogged?.('usage-1')
        return {}
      }
    )

    await run()

    const counted = vi.mocked(generateStructuredAnalysis).mock.calls.map((call) => call[3]?.counted)
    expect(counted).toEqual([true, ...Array(7).fill(false)])
  })

  it('fetches 90d data, user profile, and caches once and runs remaining batches in parallel', async () => {
    let inFlight = 0
    let maxInFlight = 0
    let parallelStarted = 0
    let releaseParallel!: () => void
    const parallelGate = new Promise<void>((resolve) => {
      releaseParallel = resolve
    })

    let callIndex = 0
    vi.mocked(generateStructuredAnalysis).mockImplementation(
      async (_prompt, _schema, _model, tracking) => {
        const current = ++callIndex
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        if (current > 1) {
          parallelStarted++
          if (parallelStarted >= 4) releaseParallel()
          await parallelGate
        }
        await tracking?.onUsageLogged?.(`usage-${current}`)
        inFlight--
        return {}
      }
    )

    await run({ force: false })

    expect(nutritionRepository.getForUser).toHaveBeenCalledTimes(1)
    expect(workoutRepository.getForUser).toHaveBeenCalledTimes(1)
    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1)
    expect(prisma.scoreTrendExplanation.findMany).toHaveBeenCalledTimes(1)
    expect(maxInFlight).toBe(4)
  })

  it('still takes exactly one quota unit when the first call or a parallel call fails', async () => {
    const loggedCountedFlags: boolean[] = []
    let callIndex = 0
    vi.mocked(generateStructuredAnalysis).mockImplementation(
      async (_prompt, _schema, _model, tracking) => {
        const current = ++callIndex
        // First call fails before logging usage; a later parallel call also fails.
        if (current === 1 || current === 4) {
          throw new Error(`boom-${current}`)
        }
        loggedCountedFlags.push(Boolean(tracking?.counted))
        await tracking?.onUsageLogged?.(`usage-${current}`)
        return {}
      }
    )

    const result = await run()

    expect(result).toMatchObject({ success: false, failed: 10 })
    expect(generateStructuredAnalysis).toHaveBeenCalledTimes(8)
    expect(loggedCountedFlags.filter(Boolean)).toHaveLength(1)
    expect(loggedCountedFlags).toEqual([true, false, false, false, false, false])
  })

  it('skips cached periods without calling Gemini', async () => {
    vi.mocked(prisma.scoreTrendExplanation.findMany).mockResolvedValue(
      ['overall', 'macroBalance', 'quality', 'adherence', 'hydration'].map((metric) => ({
        type: 'nutrition',
        period: 7,
        metric,
        // Of the score that the data still gives, else it is generated again
        score: metric === 'overall' ? 7 : null
      })) as any
    )
    vi.mocked(generateStructuredAnalysis).mockImplementation(
      async (_prompt, _schema, _model, tracking) => {
        await tracking?.onUsageLogged?.('usage-1')
        return {}
      }
    )

    const result = await run({ force: false })

    expect(result).toMatchObject({ skipped: 5, failed: 0 })
    expect(generateStructuredAnalysis).toHaveBeenCalledTimes(7)
  })

  it('has time for all eight AI calls', () => {
    expect((generateScoreExplanationsTask as any).maxDuration).toBeGreaterThan(8 * 240)
  })

  it('averages the nutrition days that the pages average (CW-1466)', async () => {
    const day = { date: new Date('2026-12-20'), calories: 2000 }
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([
      { ...day, overallScore: 8, qualityScore: 8 },
      { ...day, overallScore: null, qualityScore: 2 }
    ] as any)

    await run()

    const prompt = vi
      .mocked(generateStructuredAnalysis)
      .mock.calls.map((call) => call[0])
      .find((text) => text.includes('kcal'))!
    expect(prompt).toContain('Quality: 8.0/10')
  })

  it('does not read the zeros of a day with calories alone as macros', async () => {
    const zeros = { protein: 0, carbs: 0, fat: 0, waterMl: 0 }
    vi.mocked(nutritionRepository.getForUser).mockResolvedValueOnce([
      { date: new Date('2026-12-20'), calories: 2000, overallScore: 8, ...zeros }
    ] as any)

    await run()

    const prompts = vi.mocked(generateStructuredAnalysis).mock.calls.map((call) => call[0])
    expect(prompts.find((text) => text.includes('kcal'))).toContain(
      '2000kcal (P:N/A C:N/A F:N/A) Water: N/A'
    )
  })

  it('averages each score over the workouts that have it', async () => {
    const day = { date: new Date('2026-12-20'), durationSec: 3600, overallScore: 8 }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { ...day, technicalScore: 8 },
      { ...day, technicalScore: null }
    ] as any)

    await run()

    const prompt = vi
      .mocked(generateStructuredAnalysis)
      .mock.calls.map((call) => call[0])
      .find((text) => text.includes('workout trends'))!
    expect(prompt).toContain('Technical: 8.0/10')
    expect(prompt).toContain('Effort: N/A')
  })

  it('counts every workout and explains single scores without an overall one', async () => {
    const day = { date: new Date('2026-12-20'), durationSec: 3600, overallScore: null }
    vi.mocked(workoutRepository.getForUser).mockResolvedValueOnce([
      { ...day, technicalScore: 8 },
      day,
      day
    ] as any)

    await run()

    const prompt = vi
      .mocked(generateStructuredAnalysis)
      .mock.calls.map((call) => call[0])
      .find((text) => text.includes('workout trends'))!
    expect(prompt).toContain('Total Workouts: 3')
    expect(prompt).toContain('Technical: 8.0/10')
    expect(prompt).toContain('Overall Score: N/A')
  })
})
