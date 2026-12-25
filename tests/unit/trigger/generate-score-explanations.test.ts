import { beforeEach, describe, expect, it, vi } from 'vitest'
import { generateScoreExplanationsTask } from '../../../trigger/generate-score-explanations'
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
    user: { findUnique: vi.fn().mockResolvedValue({ language: 'English' }) },
    scoreTrendExplanation: { upsert: vi.fn(), count: vi.fn() }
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
  getUserLocalDate: () => new Date('2026-12-01'),
  formatDateUTC: () => '2026-12-20',
  formatUserDate: () => '2026-12-20'
}))

describe('generate-score-explanations (CW-850)', () => {
  const deadline = () => new DOMException('exceeded its time limit', 'TimeoutError')
  let controller: AbortController

  // As the worker does it: the handler reads the run from `ctx` and the signal from the registry.
  const run = () => {
    registerCanonicalTaskHandler('generate-score-explanations', (payload, context) =>
      (generateScoreExplanationsTask as any).run(payload, { ctx: { run: { id: context?.runId } } })
    )
    return executeRegisteredTask(
      'generate-score-explanations',
      { userId: 'user-1', force: true },
      { runId: 'run-1', signal: controller.signal }
    )
  }

  beforeEach(() => {
    vi.mocked(dispatchTask).mockReset()
    vi.mocked(generateStructuredAnalysis).mockReset().mockResolvedValue({})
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

  it('has time for all eight AI calls', () => {
    expect((generateScoreExplanationsTask as any).maxDuration).toBeGreaterThan(8 * 240)
  })
})
