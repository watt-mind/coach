import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  enqueuePlannedWorkoutStructureGeneration,
  enqueuePlannedWorkoutStructureAdjustment,
  restartStructureGeneration
} from '../../../../server/utils/planned-workout-structure-trigger'
import {
  beginStructureGenerationRun,
  attachTriggerRunId,
  isRestartOutdated,
  markStructureGenerationRunFailed
} from '../../../../server/utils/structure-generation-run'
import { publishTaskRunStartedEvent } from '../../../../server/utils/task-run-events'
import { dispatchTask } from '../../../../server/utils/task-dispatcher'

const usage = vi.hoisted(() => ({ findFirst: vi.fn(), count: vi.fn(), updateMany: vi.fn() }))
vi.mock('../../../../server/utils/db', () => ({ prisma: { llmUsage: usage } }))

vi.mock('../../../../server/utils/structure-generation-run', () => ({
  beginStructureGenerationRun: vi.fn(),
  attachTriggerRunId: vi.fn(),
  isRestartOutdated: vi.fn(async () => false),
  IS_RESTART_KEY: 'isRestart',
  markStructureGenerationRunFailed: vi.fn()
}))

vi.mock('../../../../server/utils/task-dispatcher', () => ({
  dispatchTask: vi.fn()
}))

vi.mock('../../../../server/utils/task-run-events', () => ({
  publishTaskRunStartedEvent: vi.fn()
}))

describe('planned workout structure trigger enqueue failures', () => {
  const generation = {
    runId: 'db-run-1',
    generationRevision: 3,
    idempotencyKey: 'structure-generate:pw-1:rev-3'
  }

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(beginStructureGenerationRun).mockResolvedValue(generation)
    vi.mocked(dispatchTask).mockImplementation(async (taskId) => ({
      id: taskId === 'adjust-structured-workout' ? 'trigger-run-2' : 'trigger-run-1'
    }))
    vi.mocked(attachTriggerRunId).mockResolvedValue(undefined)
    vi.mocked(publishTaskRunStartedEvent).mockResolvedValue(undefined)
  })

  it('marks the database run failed when trigger rejection happens after begin', async () => {
    vi.mocked(dispatchTask).mockRejectedValue(new Error('Trigger rejected'))

    const result = await enqueuePlannedWorkoutStructureGeneration({
      userId: 'user-1',
      plannedWorkoutId: 'pw-1',
      source: 'api'
    })

    expect(result).toEqual({ status: 'failed', error: 'Trigger rejected' })
    expect(markStructureGenerationRunFailed).toHaveBeenCalledWith('db-run-1', 'Trigger rejected')
    expect(attachTriggerRunId).not.toHaveBeenCalled()
  })

  it('marks the database run failed when trigger id attachment fails', async () => {
    vi.mocked(attachTriggerRunId).mockRejectedValue(new Error('Attach failed'))

    const result = await enqueuePlannedWorkoutStructureGeneration({
      userId: 'user-1',
      plannedWorkoutId: 'pw-1',
      source: 'api'
    })

    expect(result).toEqual({ status: 'failed', error: 'Attach failed' })
    expect(markStructureGenerationRunFailed).toHaveBeenCalledWith('db-run-1', 'Attach failed')
    expect(dispatchTask).toHaveBeenCalledWith(
      'generate-structured-workout',
      expect.any(Object),
      expect.any(Object)
    )
  })

  it('keeps the database run active when only start-event publication fails', async () => {
    vi.mocked(publishTaskRunStartedEvent).mockRejectedValue(new Error('Event bus down'))

    const result = await enqueuePlannedWorkoutStructureGeneration({
      userId: 'user-1',
      plannedWorkoutId: 'pw-1',
      source: 'api'
    })

    expect(result.status).toBe('queued')
    expect(markStructureGenerationRunFailed).not.toHaveBeenCalled()
    expect(attachTriggerRunId).toHaveBeenCalledWith('db-run-1', 'trigger-run-1')
  })

  it('marks adjustment runs failed when enqueue fails', async () => {
    vi.mocked(dispatchTask).mockRejectedValue(new Error('Adjust trigger failed'))

    const result = await enqueuePlannedWorkoutStructureAdjustment({
      userId: 'user-1',
      plannedWorkoutId: 'pw-1',
      adjustments: { feedback: 'easier' },
      source: 'api'
    })

    expect(result).toEqual({ status: 'failed', error: 'Adjust trigger failed' })
    expect(markStructureGenerationRunFailed).toHaveBeenCalledWith(
      'db-run-1',
      'Adjust trigger failed'
    )
  })
})

describe('restartStructureGeneration', () => {
  const run = {
    id: 'db-run-1',
    mode: 'generate',
    source: 'block',
    requestSnapshot: { targetingOverride: { primary: 'power' }, generatorOverride: 'legacy_json' },
    startedAt: new Date(),
    createdAt: new Date()
  }
  const restart = (keepOverrides: boolean) =>
    restartStructureGeneration({
      userId: 'u1',
      plannedWorkoutId: 'pw-1',
      run,
      keepOverrides,
      structureRevision: 2
    })

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(beginStructureGenerationRun).mockResolvedValue({
      runId: 'db-run-2',
      generationRevision: 4,
      idempotencyKey: 'k'
    })
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'trigger-run-3' })
  })

  it('gives back the unit of the superseded run before the new one takes its own', async () => {
    usage.findFirst.mockResolvedValue({ id: 'usage-1' })
    usage.count.mockResolvedValue(0)

    await restart(true)

    expect(usage.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: 'usage-1', counted: true },
      data: { counted: false, errorType: 'run_failed' }
    })
    expect(usage.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(beginStructureGenerationRun).mock.invocationCallOrder[0]!
    )
    expect(vi.mocked(beginStructureGenerationRun).mock.calls[0]![0]).toMatchObject({
      reserveQuota: true,
      source: 'block',
      requestSnapshot: run.requestSnapshot,
      restartOf: { runId: 'db-run-1', structureRevision: 2 }
    })
  })

  it('leaves a newer generation and its allowance alone (CW-1476)', async () => {
    vi.mocked(isRestartOutdated).mockResolvedValueOnce(true)
    await restart(true)
    expect(usage.findFirst).not.toHaveBeenCalled()
    expect(beginStructureGenerationRun).not.toHaveBeenCalled()

    // The newer one began after the first look.
    vi.mocked(beginStructureGenerationRun).mockResolvedValueOnce(null as any)
    await restart(true)
    expect(dispatchTask).not.toHaveBeenCalled()
    expect(markStructureGenerationRunFailed).not.toHaveBeenCalledWith(null, expect.anything())
  })

  it('drops the overrides of another sport and never fails the edit', async () => {
    usage.findFirst.mockResolvedValue(null)
    await restart(false)
    expect(vi.mocked(beginStructureGenerationRun).mock.calls[0]![0].requestSnapshot).toMatchObject({
      targetingOverride: null,
      generatorOverride: null
    })
    vi.mocked(beginStructureGenerationRun).mockRejectedValue(
      Object.assign(new Error('quota'), { statusCode: 429 })
    )
    await expect(restart(true)).resolves.toBeUndefined()
  })
})
