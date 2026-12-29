import type { Prisma } from '@prisma/client'
import { prisma } from './db'
import { checkQuota } from './quotas/engine'
import { quotaUsageOperations } from './quotas/registry'
import type { StructureRunSource } from './trigger-run-tags'
import { lockUser, USER_LOCK_TRANSACTION } from './user-lock'
import { STRUCTURE_GENERATION_RUN_STALE_AFTER_MS } from './workout-ai-timeouts'

export type StructureGenerationMode = 'generate' | 'adjust'
export type StructureGenerationRunStatus =
  'PENDING' | 'RUNNING' | 'COMPLETED' | 'STALE' | 'FAILED' | 'SUPERSEDED'

const ACTIVE_STATUSES: StructureGenerationRunStatus[] = ['PENDING', 'RUNNING']

export type BeginStructureGenerationRunOptions = {
  plannedWorkoutId: string
  userId: string
  mode: StructureGenerationMode
  source: StructureRunSource
  requestSnapshot?: Record<string, unknown>
  /** Adds what an adjustment that still runs was asked for, as this run takes its place. */
  mergeRunning?: (running: Record<string, any>) => Record<string, unknown>
  /** The worker will not check the quota again, so the new run has to fit in the allowance. */
  reserveQuota?: boolean
  /** Begins nothing, and returns null, when this restart is outdated. */
  restartOf?: RestartOrigin
}

/** The run that an edit superseded, and the version of the steps that the edit left behind. */
export type RestartOrigin = { runId: string; structureRevision: number }

export type BeginStructureGenerationRunResult = {
  runId: string
  generationRevision: number
  idempotencyKey: string
  /** The request together with the one of the adjustment that this run replaced. */
  mergedRequest?: Record<string, unknown>
}

function buildIdempotencyKey(
  mode: StructureGenerationMode,
  plannedWorkoutId: string,
  generationRevision: number
) {
  return `structure-${mode}:${plannedWorkoutId}:rev-${generationRevision}`
}

/**
 * Throws the quota error when the usage and the active runs of the user leave no room for
 * another one. Requires the user lock.
 */
async function assertStructureQuotaAvailable(tx: Prisma.TransactionClient, userId: string) {
  const staleBefore = new Date(Date.now() - STRUCTURE_GENERATION_RUN_STALE_AFTER_MS)
  const active = await tx.workoutStructureGenerationRun.findMany({
    where: {
      userId,
      status: { in: ACTIVE_STATUSES },
      OR: [
        { startedAt: { gte: staleBefore } },
        { startedAt: null, createdAt: { gte: staleBefore } }
      ]
    },
    select: { plannedWorkoutId: true, startedAt: true }
  })

  // A run logs its usage before it ends. From then on the usage holds its unit.
  const started = active.filter((run) => run.startedAt)
  const logged = started.length
    ? await tx.llmUsage.findMany({
        where: {
          userId,
          success: true,
          counted: true,
          operation: { in: quotaUsageOperations('generate_structured_workout') },
          OR: started.map((run) => ({
            entityId: run.plannedWorkoutId,
            createdAt: { gte: run.startedAt! }
          }))
        },
        select: { entityId: true }
      })
    : []
  const loggedIds = new Set(logged.map((usage) => usage.entityId))
  const reserved = active.filter((run) => !loggedIds.has(run.plannedWorkoutId)).length

  await checkQuota(userId, 'generate_structured_workout', { client: tx, reserved })
}

/** Whether a newer run has followed, or the steps were changed, since the edit. */
export async function isRestartOutdated(
  client: Prisma.TransactionClient,
  plannedWorkoutId: string,
  { runId, structureRevision }: RestartOrigin
) {
  const latest = await client.workoutStructureGenerationRun.findFirst({
    where: { plannedWorkoutId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, plannedWorkout: { select: { structureRevision: true } } }
  })
  return latest?.id !== runId || latest.plannedWorkout.structureRevision !== structureRevision
}

/**
 * Atomically supersedes active runs, bumps generationRevision, and records a new run. With
 * `reserveQuota` the active run also holds one unit of the user's allowance until it ends.
 */
export async function beginStructureGenerationRun(
  options: BeginStructureGenerationRunOptions & { restartOf?: undefined }
): Promise<BeginStructureGenerationRunResult>
export async function beginStructureGenerationRun(
  options: BeginStructureGenerationRunOptions
): Promise<BeginStructureGenerationRunResult | null>
export async function beginStructureGenerationRun(
  options: BeginStructureGenerationRunOptions
): Promise<BeginStructureGenerationRunResult | null> {
  return prisma.$transaction(async (tx) => {
    // Edits of the steps change the same workout and runs. For the quota, it also makes concurrent
    // requests see each other's runs.
    await lockUser(tx, options.userId)

    const workout = await tx.plannedWorkout.findFirst({
      where: { id: options.plannedWorkoutId, userId: options.userId },
      select: { id: true }
    })
    if (!workout) throw new Error('Planned workout not found')

    // A retry of the same ad-hoc workout can arrive before the queue returns its job id.
    if (options.source === 'ad-hoc' && !options.restartOf) {
      const pending = await tx.workoutStructureGenerationRun.findFirst({
        where: { plannedWorkoutId: options.plannedWorkoutId, source: 'ad-hoc', status: 'PENDING' },
        select: { id: true, generationRevision: true, idempotencyKey: true }
      })
      if (pending) {
        const { id, ...generation } = pending
        return { runId: id, ...generation }
      }
    }

    if (options.restartOf) {
      // A run that begins at the same time has to commit before the check or wait for this one.
      await tx.$queryRaw`
        SELECT "id" FROM "PlannedWorkout" WHERE "id" = ${options.plannedWorkoutId} FOR UPDATE`
      if (await isRestartOutdated(tx, options.plannedWorkoutId, options.restartOf)) return null
    }

    const running = options.mergeRunning
      ? await findUnfinishedRequest(tx, options.plannedWorkoutId)
      : null
    const mergedRequest =
      running?.mode === 'adjust' && running.requestSnapshot
        ? options.mergeRunning!(running.requestSnapshot as Record<string, any>)
        : undefined

    await tx.workoutStructureGenerationRun.updateMany({
      where: {
        plannedWorkoutId: options.plannedWorkoutId,
        status: { in: ACTIVE_STATUSES }
      },
      data: { status: 'SUPERSEDED', completedAt: new Date() }
    })

    if (options.reserveQuota) await assertStructureQuotaAvailable(tx, options.userId)

    const updated = await tx.plannedWorkout.update({
      where: { id: options.plannedWorkoutId },
      data: { generationRevision: { increment: 1 } },
      select: { generationRevision: true }
    })

    const idempotencyKey = buildIdempotencyKey(
      options.mode,
      options.plannedWorkoutId,
      updated.generationRevision
    )

    const run = await tx.workoutStructureGenerationRun.create({
      data: {
        plannedWorkoutId: options.plannedWorkoutId,
        userId: options.userId,
        mode: options.mode,
        generationRevision: updated.generationRevision,
        idempotencyKey,
        status: 'PENDING',
        source: options.source,
        requestSnapshot: (mergedRequest || options.requestSnapshot || undefined) as
          Prisma.InputJsonValue | undefined
      }
    })

    return {
      runId: run.id,
      generationRevision: updated.generationRevision,
      idempotencyKey,
      ...(mergedRequest && { mergedRequest })
    }
  }, USER_LOCK_TRANSACTION)
}

export async function markStructureGenerationRunRunning(
  runId: string,
  triggerRunId?: string | null
) {
  await prisma.workoutStructureGenerationRun.updateMany({
    where: { id: runId, status: { in: ACTIVE_STATUSES } },
    data: {
      status: 'RUNNING',
      triggerRunId: triggerRunId || undefined,
      startedAt: new Date()
    }
  })
}

export async function markStructureGenerationRunCompleted(runId: string) {
  await prisma.workoutStructureGenerationRun.updateMany({
    where: { id: runId, status: { in: [...ACTIVE_STATUSES, 'RUNNING'] } },
    data: { status: 'COMPLETED', completedAt: new Date(), error: null }
  })
}

export async function markStructureGenerationRunStale(runId: string) {
  await prisma.workoutStructureGenerationRun.updateMany({
    where: { id: runId, status: { in: [...ACTIVE_STATUSES, 'RUNNING'] } },
    data: {
      status: 'STALE',
      completedAt: new Date(),
      error: 'Superseded by a newer generation revision before persistence'
    }
  })
}

export async function markStructureGenerationRunFailed(runId: string, error: string) {
  await prisma.workoutStructureGenerationRun.updateMany({
    where: { id: runId, status: { in: [...ACTIVE_STATUSES, 'RUNNING'] } },
    data: {
      status: 'FAILED',
      completedAt: new Date(),
      error: error.slice(0, 2000)
    }
  })
}

/** Returns false when the run revision no longer matches the workout fence. */
export async function isStructureGenerationRunCurrent(runId: string): Promise<boolean> {
  const run = await prisma.workoutStructureGenerationRun.findUnique({
    where: { id: runId },
    select: {
      generationRevision: true,
      plannedWorkout: { select: { generationRevision: true } }
    }
  })
  if (!run) return false
  return run.generationRevision === run.plannedWorkout.generationRevision
}

/** Ends the run that the cancelled background job was to work on. */
export async function failCanceledStructureGenerationRun(triggerRunId: string, userId: string) {
  await prisma.workoutStructureGenerationRun.updateMany({
    where: { triggerRunId, userId, status: { in: ACTIVE_STATUSES } },
    data: { status: 'FAILED', completedAt: new Date(), error: 'Canceled by the user' }
  })
}

export async function attachTriggerRunId(runId: string, triggerRunId: string) {
  await prisma.workoutStructureGenerationRun.update({
    where: { id: runId },
    data: { triggerRunId }
  })
}

/**
 * Returns true when this workout has a run genuinely in progress. Also self-heals: a hard
 * Trigger.dev `maxDuration` kill skips the task's own lifecycle hooks (see
 * STRUCTURE_GENERATION_RUN_STALE_AFTER_MS), so a PENDING/RUNNING row can outlive the run that
 * created it. Any such row older than the stale threshold is reconciled to FAILED here and does
 * not count as active, so callers (the "still generating" UI gate, the chat tool's in-flight
 * guard) recover on their own without needing a separate reconciliation job.
 */
export async function hasActiveStructureGenerationRun(plannedWorkoutId: string): Promise<boolean> {
  const activeRuns = await prisma.workoutStructureGenerationRun.findMany({
    where: {
      plannedWorkoutId,
      status: { in: ACTIVE_STATUSES }
    },
    select: { id: true, startedAt: true, createdAt: true }
  })
  if (activeRuns.length === 0) return false

  const now = Date.now()
  let stillActive = false

  for (const run of activeRuns) {
    const referenceTime = (run.startedAt ?? run.createdAt).getTime()
    if (now - referenceTime > STRUCTURE_GENERATION_RUN_STALE_AFTER_MS) {
      await markStructureGenerationRunFailed(
        run.id,
        'Generation timed out before the task could report completion.'
      )
    } else {
      stillActive = true
    }
  }

  return stillActive
}

/** The run that a workout is waiting for, or null. One that timed out does not count. */
export async function findActiveStructureGenerationRun(
  plannedWorkoutId: string,
  client: Prisma.TransactionClient = prisma
) {
  const run = await client.workoutStructureGenerationRun.findFirst({
    where: { plannedWorkoutId, status: { in: ACTIVE_STATUSES } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      mode: true,
      source: true,
      requestSnapshot: true,
      startedAt: true,
      createdAt: true
    }
  })
  if (!run) return null
  const age = Date.now() - (run.startedAt ?? run.createdAt).getTime()
  return age > STRUCTURE_GENERATION_RUN_STALE_AFTER_MS ? null : run
}

/**
 * The active run whose request is not in the steps yet. A run stays active while it publishes the
 * steps that it has saved, and doing its request again would apply it twice.
 */
async function findUnfinishedRequest(tx: Prisma.TransactionClient, plannedWorkoutId: string) {
  // Runs before the workout, the lock order of the other changes. The job saves its steps without
  // the user lock, so either they are there by now or it finds a newer revision.
  await tx.$queryRaw`
    SELECT "id" FROM "WorkoutStructureGenerationRun"
    WHERE "plannedWorkoutId" = ${plannedWorkoutId} AND "status" IN ('PENDING', 'RUNNING')
    ORDER BY "id" FOR UPDATE`
  await tx.$queryRaw`SELECT "id" FROM "PlannedWorkout" WHERE "id" = ${plannedWorkoutId} FOR UPDATE`
  const run = await findActiveStructureGenerationRun(plannedWorkoutId, tx)
  if (!run?.startedAt) return run
  const workout = await tx.plannedWorkout.findUnique({
    where: { id: plannedWorkoutId },
    select: { lastStructureEditSource: true, lastStructureEditedAt: true }
  })
  const isSaved =
    workout?.lastStructureEditSource === 'AI' &&
    workout.lastStructureEditedAt !== null &&
    workout.lastStructureEditedAt >= run.startedAt
  return isSaved ? null : run
}

/** What `isBeingAdjusted` reads of a planned workout. */
export const RUNNING_ADJUSTMENTS = {
  where: { mode: 'adjust', status: { in: ACTIVE_STATUSES } },
  select: { startedAt: true, createdAt: true }
} satisfies Prisma.PlannedWorkout$structureGenerationRunsArgs

/**
 * Whether the athlete's adjustment of a session still runs. The session becomes theirs only once the
 * new steps are saved, so until then the planners have to leave it alone because of the run. One
 * that failed, was cancelled or timed out holds nothing.
 */
export function isBeingAdjusted(workout: {
  structureGenerationRuns?: Array<{ startedAt: Date | null; createdAt: Date }>
}) {
  const staleBefore = Date.now() - STRUCTURE_GENERATION_RUN_STALE_AFTER_MS
  return Boolean(
    workout.structureGenerationRuns?.some(
      (run) => (run.startedAt ?? run.createdAt).getTime() >= staleBefore
    )
  )
}

/** The sessions that `isBeingAdjusted` holds for, as a filter. */
export function beingAdjustedWhere() {
  const staleBefore = new Date(Date.now() - STRUCTURE_GENERATION_RUN_STALE_AFTER_MS)
  return {
    structureGenerationRuns: {
      some: {
        ...RUNNING_ADJUSTMENTS.where,
        OR: [
          { startedAt: { gte: staleBefore } },
          { startedAt: null, createdAt: { gte: staleBefore } }
        ]
      }
    }
  } satisfies Prisma.PlannedWorkoutWhereInput
}

export async function supersedeActiveStructureGenerationRuns(
  plannedWorkoutId: string,
  tx?: import('@prisma/client').Prisma.TransactionClient
) {
  const client = tx || prisma
  await client.workoutStructureGenerationRun.updateMany({
    where: {
      plannedWorkoutId,
      status: { in: ACTIVE_STATUSES }
    },
    data: { status: 'SUPERSEDED', completedAt: new Date() }
  })
}

/** In the request of a superseded run whose workout still needs its steps generated. */
const RESTART_KEY = 'restartAfterEdit'

/** In the request of a run that follows a superseded one. */
export const IS_RESTART_KEY = 'isRestart'

type ActiveRun = NonNullable<Awaited<ReturnType<typeof findActiveStructureGenerationRun>>>

/**
 * Notes on a run, before an edit supersedes it, that the generation has to start again. It is saved
 * together with the edit, so `findInterruptedRestarts` finds it when the request ends before the restart.
 */
export async function markRunForRestart(
  tx: Prisma.TransactionClient,
  plannedWorkoutId: string,
  run: ActiveRun,
  keepOverrides: boolean
) {
  const request = run.requestSnapshot as Prisma.JsonObject | null
  await tx.workoutStructureGenerationRun.updateMany({
    where: { plannedWorkoutId, status: { in: ACTIVE_STATUSES } },
    data: { requestSnapshot: { ...request, [RESTART_KEY]: { keepOverrides } } }
  })
}

/**
 * What is left to do for restarts whose request ended early: the marked runs of these workouts that
 * no newer run has followed, and the newer runs that were saved but may have no job.
 */
export async function findInterruptedRestarts(plannedWorkoutIds: string[]) {
  if (plannedWorkoutIds.length === 0) return { toRestart: [], toDispatch: [] }
  const latest = await prisma.workoutStructureGenerationRun.findMany({
    where: { plannedWorkoutId: { in: plannedWorkoutIds } },
    orderBy: { createdAt: 'desc' },
    distinct: ['plannedWorkoutId'],
    select: {
      id: true,
      plannedWorkoutId: true,
      status: true,
      triggerRunId: true,
      generationRevision: true,
      idempotencyKey: true,
      mode: true,
      source: true,
      requestSnapshot: true,
      startedAt: true,
      createdAt: true
    }
  })
  const requestOf = (run: (typeof latest)[number]) =>
    run.requestSnapshot as Record<string, any> | null
  return {
    toRestart: latest.flatMap((run) => {
      const restart = requestOf(run)?.[RESTART_KEY]
      if (run.status !== 'SUPERSEDED' || !restart) return []
      const { plannedWorkoutId } = run
      return [{ plannedWorkoutId, run, keepOverrides: Boolean(restart.keepOverrides) }]
    }),
    toDispatch: latest.filter(
      (run) => run.status === 'PENDING' && !run.triggerRunId && requestOf(run)?.[IS_RESTART_KEY]
    )
  }
}
