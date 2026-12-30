import { prisma } from './db'
import { releaseRunUsage } from './quotas/run-usage'
import { publishTaskRunStartedEvent } from './task-run-events'
import { isQuotaExceededError } from './quotas/engine'
import { dispatchTask } from './task-dispatcher'
import { structureGenerationRunTags, type StructureRunSource } from './trigger-run-tags'
import type { WorkoutTargetingOverride } from '../../trigger/utils/workout-targeting'
import type { StructuredWorkoutGeneratorMode } from './structured-workout-generator'
import {
  beginStructureGenerationRun,
  attachTriggerRunId,
  markStructureGenerationRunFailed,
  isRestartOutdated,
  IS_RESTART_KEY,
  type BeginStructureGenerationRunResult,
  type findActiveStructureGenerationRun,
  type findInterruptedRestarts,
  type RestartOrigin,
  type StructureGenerationMode
} from './structure-generation-run'

export type StructureGenerationStatus = 'queued' | 'skipped' | 'failed' | 'exists'

export type StructureEnqueueResult =
  | {
      status: 'queued'
      runId: string
      generationRunId: string
      generationRevision: number
      /** An adjustment that was still running is done together with this one. */
      includesEarlier?: boolean
    }
  | { status: 'failed'; error: string }

const structureUsageOperation = (mode: StructureGenerationMode) =>
  mode === 'adjust' ? 'adjust_structured_workout' : 'generate_structured_workout'

function formatTriggerError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Failed to start structure generation'
}

async function markEnqueueRunFailed(runId: string | null, error: unknown) {
  if (!runId) return
  try {
    await markStructureGenerationRunFailed(runId, formatTriggerError(error))
  } catch (markError) {
    console.error('Failed to mark structure generation run failed:', markError)
  }
}

type GenerationRequest = {
  targetingOverride?: WorkoutTargetingOverride | null
  generatorOverride?: StructuredWorkoutGeneratorMode | null
  quotaCheckedAtEnqueue?: boolean
  /** Hash of the remote version that the athlete chose to replace with the new steps. */
  resolvedConflictHash?: string | null
}

/** Starts the job of a saved run. The key of the run keeps a repeated call from adding another. */
async function dispatchGeneration(options: {
  userId: string
  plannedWorkoutId: string
  source: StructureRunSource
  generation: BeginStructureGenerationRunResult
  request: GenerationRequest
}): Promise<StructureEnqueueResult> {
  const { userId, plannedWorkoutId, source, generation, request } = options
  const tags = structureGenerationRunTags({
    userId,
    plannedWorkoutId,
    source
  })
  const handle = await dispatchTask(
    'generate-structured-workout',
    {
      plannedWorkoutId,
      targetingOverride: request.targetingOverride ?? null,
      generatorOverride: request.generatorOverride ?? null,
      generationRevision: generation.generationRevision,
      generationRunId: generation.runId,
      quotaCheckedAtEnqueue: Boolean(request.quotaCheckedAtEnqueue),
      ...(request.resolvedConflictHash && { resolvedConflictHash: request.resolvedConflictHash }),
      requestedAt: new Date().toISOString()
    },
    {
      tags,
      concurrencyKey: userId,
      id: generation.idempotencyKey
    }
  )
  await attachTriggerRunId(generation.runId, handle.id)
  try {
    await publishTaskRunStartedEvent(userId, 'generate-structured-workout', handle, { tags })
  } catch (eventError) {
    // The Trigger task is already running; do not mark the DB run failed.
    console.error('Failed to publish structure generation started event:', eventError)
  }
  return {
    status: 'queued',
    runId: handle.id,
    generationRunId: generation.runId,
    generationRevision: generation.generationRevision
  }
}

/** Throws the quota error when `quotaCheckedAtEnqueue` is set and no allowance is left. */
export async function enqueuePlannedWorkoutStructureGeneration(
  options: GenerationRequest & {
    userId: string
    plannedWorkoutId: string
    source?: StructureRunSource
    /** Starts nothing when this restart is outdated. */
    restartOf?: RestartOrigin
  }
): Promise<StructureEnqueueResult> {
  const {
    userId,
    plannedWorkoutId,
    targetingOverride = null,
    generatorOverride = null,
    source = 'chat',
    quotaCheckedAtEnqueue = false,
    resolvedConflictHash = null,
    restartOf
  } = options
  const request = { targetingOverride, generatorOverride, quotaCheckedAtEnqueue }

  let generationRunId: string | null = null
  try {
    const generation = await beginStructureGenerationRun({
      plannedWorkoutId,
      userId,
      mode: 'generate',
      source,
      requestSnapshot: { ...request, ...(restartOf && { [IS_RESTART_KEY]: true }) },
      reserveQuota: quotaCheckedAtEnqueue,
      ...(restartOf && { restartOf })
    })
    if (!generation) return { status: 'failed', error: 'A newer change replaced this restart' }
    generationRunId = generation.runId
    return await dispatchGeneration({
      userId,
      plannedWorkoutId,
      source,
      generation,
      request: { ...request, resolvedConflictHash }
    })
  } catch (error) {
    if (isQuotaExceededError(error)) throw error
    await markEnqueueRunFailed(generationRunId, error)
    console.error('Failed to trigger structured workout generation:', error)
    return { status: 'failed', error: formatTriggerError(error) }
  }
}

/** Starts the job of a run whose request ended between saving and dispatching it. Never throws. */
export async function dispatchSavedGeneration(
  userId: string,
  run: Pick<
    Awaited<ReturnType<typeof findInterruptedRestarts>>['toDispatch'][number],
    | 'id'
    | 'plannedWorkoutId'
    | 'generationRevision'
    | 'idempotencyKey'
    | 'source'
    | 'requestSnapshot'
  >
) {
  try {
    await dispatchGeneration({
      userId,
      plannedWorkoutId: run.plannedWorkoutId,
      source: run.source as StructureRunSource,
      generation: { ...run, runId: run.id },
      request: run.requestSnapshot as GenerationRequest
    })
  } catch (error) {
    // The run stays as it is, so the next repeat of the save can try again.
    console.error('Failed to start a saved structure generation:', error)
  }
}

/**
 * Generates a workout again whose edit superseded `run`. The earlier run has no result, so the unit
 * it took goes to the new one. Does nothing when a newer generation was started or the steps were
 * changed since. Never throws: the edit itself is saved.
 */
export async function restartStructureGeneration(options: {
  userId: string
  plannedWorkoutId: string
  run: NonNullable<Awaited<ReturnType<typeof findActiveStructureGenerationRun>>>
  /** Targets and generator chosen for the earlier run do not fit another sport. */
  keepOverrides: boolean
  /** Of the workout as the edit saved it. */
  structureRevision: number
}) {
  const { userId, plannedWorkoutId, run, keepOverrides, structureRevision } = options
  const restartOf = { runId: run.id, structureRevision }
  try {
    if (await isRestartOutdated(prisma, plannedWorkoutId, restartOf)) return
    const operation = structureUsageOperation(run.mode as StructureGenerationMode)
    const usage =
      run.startedAt &&
      (await prisma.llmUsage.findFirst({
        where: {
          userId,
          entityId: plannedWorkoutId,
          operation,
          success: true,
          counted: true,
          createdAt: { gte: run.startedAt }
        },
        select: { id: true }
      }))
    if (usage) await releaseRunUsage({ userId, operation, usageId: usage.id })

    const request = (keepOverrides ? run.requestSnapshot : null) as Record<string, any> | null
    await enqueuePlannedWorkoutStructureGeneration({
      userId,
      plannedWorkoutId,
      targetingOverride: request?.targetingOverride,
      generatorOverride: request?.generatorOverride,
      source: run.source as StructureRunSource,
      quotaCheckedAtEnqueue: true,
      restartOf
    })
  } catch (error) {
    console.error('Failed to restart structure generation after an edit:', error)
  }
}

type AdjustmentRequest = {
  adjustments: Record<string, unknown>
  targetingOverride: WorkoutTargetingOverride | null
  quotaCheckedAtEnqueue: boolean
}

/** One request for both. Where they differ, the new one counts. */
function withEarlierRequest(
  request: AdjustmentRequest,
  earlier: Record<string, any>
): AdjustmentRequest {
  const { adjustments } = request
  const earlierFeedback = earlier.adjustments?.feedback
  return {
    ...request,
    adjustments: {
      ...adjustments,
      feedback: earlierFeedback
        ? `${adjustments.feedback}\n\nAn earlier request that is not done yet. Do it too, except where the request above says otherwise:\n${earlierFeedback}`
        : adjustments.feedback,
      durationMinutes: adjustments.durationMinutes ?? earlier.adjustments?.durationMinutes,
      intensity: adjustments.intensity ?? earlier.adjustments?.intensity
    },
    targetingOverride: request.targetingOverride || earlier.targetingOverride || null
  }
}

/** Throws the quota error when `quotaCheckedAtEnqueue` is set and no allowance is left. */
export async function enqueuePlannedWorkoutStructureAdjustment(options: {
  userId: string
  plannedWorkoutId: string
  adjustments: Record<string, unknown>
  targetingOverride?: WorkoutTargetingOverride | null
  source?: StructureRunSource
  quotaCheckedAtEnqueue?: boolean
  /** Also does what an adjustment that still runs was asked for. */
  includeRunning?: boolean
}): Promise<StructureEnqueueResult> {
  const { userId, plannedWorkoutId, source = 'api', quotaCheckedAtEnqueue = false } = options
  const requested: AdjustmentRequest = {
    adjustments: options.adjustments,
    targetingOverride: options.targetingOverride ?? null,
    quotaCheckedAtEnqueue
  }

  let generationRunId: string | null = null
  try {
    const generation = await beginStructureGenerationRun({
      plannedWorkoutId,
      userId,
      mode: 'adjust',
      source,
      requestSnapshot: requested,
      ...(options.includeRunning && {
        mergeRunning: (running: Record<string, any>) => withEarlierRequest(requested, running)
      }),
      reserveQuota: quotaCheckedAtEnqueue
    })
    generationRunId = generation.runId
    const { adjustments, targetingOverride } = (generation.mergedRequest ??
      requested) as AdjustmentRequest
    const tags = structureGenerationRunTags({
      userId,
      plannedWorkoutId,
      source
    })
    const handle = await dispatchTask(
      'adjust-structured-workout',
      {
        plannedWorkoutId,
        adjustments,
        targetingOverride,
        generationRevision: generation.generationRevision,
        generationRunId: generation.runId,
        quotaCheckedAtEnqueue,
        requestedAt: new Date().toISOString()
      },
      {
        tags,
        concurrencyKey: userId,
        id: generation.idempotencyKey
      }
    )
    try {
      await attachTriggerRunId(generation.runId, handle.id)
    } catch (attachError) {
      await markEnqueueRunFailed(generationRunId, attachError)
      throw attachError
    }
    try {
      await publishTaskRunStartedEvent(userId, 'adjust-structured-workout', handle, { tags })
    } catch (eventError) {
      console.error('Failed to publish structure adjustment started event:', eventError)
    }
    return {
      status: 'queued',
      runId: handle.id,
      generationRunId: generation.runId,
      generationRevision: generation.generationRevision,
      ...(generation.mergedRequest && { includesEarlier: true })
    }
  } catch (error) {
    if (isQuotaExceededError(error)) throw error
    await markEnqueueRunFailed(generationRunId, error)
    console.error('Failed to trigger structured workout adjustment:', error)
    return { status: 'failed', error: formatTriggerError(error) }
  }
}

export function buildStructureGenerationMessage(options: {
  outcome: 'created' | 'already_exists'
  requested: boolean
  status: StructureGenerationStatus
}): string {
  const { outcome, requested, status } = options

  if (!requested) {
    return outcome === 'created' ? 'Planned workout created.' : 'Planned workout already exists.'
  }

  if (status === 'queued') {
    return outcome === 'created'
      ? 'Planned workout created and structured generation started.'
      : 'Planned workout already exists; structure generation started.'
  }

  if (status === 'exists') {
    return outcome === 'created'
      ? 'Planned workout created with existing structure.'
      : 'Planned workout already exists with structure.'
  }

  if (status === 'failed') {
    return outcome === 'created'
      ? 'Planned workout created, but structure generation failed to start.'
      : 'Planned workout already exists, but structure generation failed to start.'
  }

  return outcome === 'created' ? 'Planned workout created.' : 'Planned workout already exists.'
}
