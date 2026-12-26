import { prisma } from './db'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { isIntervalsEventId } from './intervals'
import { queueSyncOperation, syncPlannedWorkoutToIntervals } from './intervals-sync'
import { serializeCanonicalForIntervals } from './canonical-workout-serializer'
import { buildStructurePublishFields } from './planned-workout-structure-sync'
import { hasKnownStepDurations, hasRenderableStructure } from './structured-workout-persistence'
import { hasActiveStructureGenerationRun } from './structure-generation-run'
import { dispatchTask } from './task-dispatcher'
import {
  createZoneProfileSnapshot,
  type ZoneProfileSnapshot
} from '../../shared/structured-workout-contract'
import {
  assessWorkoutSettingsStaleness,
  type SettingsStaleness
} from '../../shared/workout-settings-staleness'

const MAX_PUBLISH_ATTEMPTS = 3

export type ManualStructureSyncStatus = 'LOCAL_ONLY' | 'SYNCED' | 'PENDING'

export type PlannedWorkoutOperationalContext = {
  sync_conflict: boolean
  has_pending_remote_structure: boolean
  structure_generation_in_flight: boolean
  settings_staleness: SettingsStaleness
  has_unresolved_targets: boolean
  structure_source: string | null
  unresolved_diagnostics_count: number
}

export function resolveManualEditZoneProfileSnapshot(options: {
  existingStructuredWorkout?: unknown
  sportSettings: any
  rebaseZones?: boolean
}) {
  if (options.rebaseZones) {
    return createZoneProfileSnapshot(options.sportSettings)
  }

  return (
    (options.existingStructuredWorkout as any)?.zoneProfileSnapshot ||
    createZoneProfileSnapshot(options.sportSettings)
  )
}

export function resolvePreservedPlannedDurationSec(options: {
  canonical: { steps?: any[]; exercises?: any[]; blocks?: any[] }
  existingDurationSec: number | null | undefined
  providedDurationSec?: unknown
  isStrengthStructure?: boolean
  refs: { ftp: number; lthr: number; maxHr: number; thresholdPace: number }
  fallbackOrder: Array<'power' | 'heartRate' | 'pace' | 'rpe'>
  workoutType?: string | null
}): number | null {
  if (
    Number.isFinite(Number(options.providedDurationSec)) &&
    Number(options.providedDurationSec) > 0
  ) {
    return Math.round(Number(options.providedDurationSec))
  }

  const calculatesDuration =
    !options.isStrengthStructure &&
    hasKnownStepDurations(options.canonical, {
      refs: options.refs,
      fallbackOrder: options.fallbackOrder,
      workoutType: options.workoutType
    })

  return calculatesDuration ? null : (options.existingDurationSec ?? null)
}

export async function buildPlannedWorkoutOperationalContext(
  userId: string,
  workout: {
    id: string
    type?: string | null
    syncConflict?: boolean | null
    pendingRemoteStructuredWorkout?: unknown
    lastGenerationSettingsSnapshot?: unknown
    createdFromSettingsSnapshot?: unknown
    structuredWorkout?: unknown
    user?: { ftp?: number | null } | null
  }
): Promise<PlannedWorkoutOperationalContext> {
  const sportSettings = await sportSettingsRepository.getForActivityType(userId, workout.type || '')
  const settingsStaleness = assessWorkoutSettingsStaleness({
    workoutType: workout.type,
    lastGenerationSettingsSnapshot: workout.lastGenerationSettingsSnapshot,
    createdFromSettingsSnapshot: workout.createdFromSettingsSnapshot,
    liveSportSettings: sportSettings,
    liveUserFtp: workout.user?.ftp
  })
  const structured = workout.structuredWorkout as any
  const diagnostics = Array.isArray(structured?.diagnostics) ? structured.diagnostics : []

  return {
    sync_conflict: Boolean(workout.syncConflict),
    has_pending_remote_structure: Boolean(workout.pendingRemoteStructuredWorkout),
    structure_generation_in_flight: await hasActiveStructureGenerationRun(workout.id),
    settings_staleness: settingsStaleness,
    has_unresolved_targets: diagnostics.length > 0,
    structure_source: typeof structured?.source === 'string' ? structured.source : null,
    unresolved_diagnostics_count: diagnostics.length
  }
}

/**
 * Queues an edit of a workout whose earlier change has not reached Intervals.icu. That change may
 * still be on its way without this edit, or wait in the queue, which skips it for a newer revision.
 */
export async function requeuePendingPublication(
  userId: string,
  workoutId: string,
  workout: { externalId?: unknown; structureRevision?: number }
) {
  const publications = {
    userId,
    entityType: 'planned_workout',
    entityId: workoutId,
    operation: { in: ['CREATE', 'UPDATE'] }
  }
  const isPublished = isIntervalsEventId(String(workout.externalId ?? ''))
  if (!isPublished) {
    const waiting = await prisma.syncQueue.count({
      where: { ...publications, status: { in: ['PENDING', 'PROCESSING'] } }
    })
    if (waiting === 0) return
  }

  await queueSyncOperation({
    userId,
    entityType: 'planned_workout',
    entityId: workoutId,
    operation: isPublished ? 'UPDATE' : 'CREATE',
    structureRevision: workout.structureRevision,
    // The queue sends the workout as it is saved then.
    payload: { id: workoutId, externalId: workout.externalId ?? null }
  })
  await prisma.syncQueue.updateMany({
    where: {
      ...publications,
      status: 'PENDING',
      structureRevision: { lt: workout.structureRevision }
    },
    data: { status: 'SUPERSEDED', completedAt: new Date(), error: null }
  })
  // The periodic sync also processes the queue, so a failed dispatch only delays the update.
  await dispatchTask('process-sync-queue', {}).catch((error) => {
    console.error('Failed to start the queued Intervals.icu update:', error)
  })
}

export async function syncManualPlannedWorkoutStructureToIntervalsIfSynced(options: {
  userId: string
  plannedWorkoutId: string
  priorSyncStatus: string | null | undefined
  updatedWorkout: {
    title: string
    description?: string | null
    type?: string | null
    structuredWorkout?: unknown
    lastGenerationSettingsSnapshot?: unknown
    createdFromSettingsSnapshot?: unknown
    structureRevision?: number
    [key: string]: unknown
  }
  canonical: {
    zoneProfileSnapshot?: unknown
    [key: string]: unknown
  }
  sportSettings: any
  liveUserFtp?: number | null
}): Promise<{ synced: boolean; sync_status: ManualStructureSyncStatus }> {
  if (options.priorSyncStatus === 'LOCAL_ONLY') {
    return { synced: false, sync_status: 'LOCAL_ONLY' }
  }

  if (options.priorSyncStatus !== 'SYNCED') {
    await requeuePendingPublication(
      options.userId,
      options.plannedWorkoutId,
      options.updatedWorkout
    )
    return { synced: false, sync_status: 'PENDING' }
  }

  let workout = options.updatedWorkout
  let canonical = options.canonical

  // An edit saved while we publish skips its own push (status is PENDING), so push it here.
  for (let attempt = 0; attempt < MAX_PUBLISH_ATTEMPTS; attempt++) {
    let syncText = ''
    try {
      syncText = serializeCanonicalForIntervals({
        title: workout.title,
        description: workout.description || '',
        type: workout.type,
        structure: canonical,
        zoneProfileSnapshot: canonical.zoneProfileSnapshot as ZoneProfileSnapshot | undefined,
        workout,
        liveSportSettings: options.sportSettings,
        liveUserFtp: options.liveUserFtp
      })
    } catch (error) {
      // An athlete who removed every step syncs the event without a structure.
      if (hasRenderableStructure(canonical)) throw error
    }

    const syncResult = await syncPlannedWorkoutToIntervals(
      'UPDATE',
      {
        ...workout,
        workout_doc: syncText
      },
      options.userId
    )

    if (syncResult.synced) {
      // Only the revision that was published may be marked clean.
      const marked = await prisma.plannedWorkout.updateMany({
        where: {
          id: options.plannedWorkoutId,
          structureRevision: workout.structureRevision as number,
          syncConflict: false
        },
        data: {
          ...buildStructurePublishFields(workout.structuredWorkout, syncResult.publishedAt),
          syncStatus: 'SYNCED',
          lastSyncedAt: syncResult.publishedAt ?? new Date(),
          syncError: null
        }
      })
      if (marked.count > 0) return { synced: true, sync_status: 'SYNCED' }
    }

    const latest = await prisma.plannedWorkout.findUnique({
      where: { id: options.plannedWorkoutId }
    })
    const hasNewerUnpublishedEdit =
      latest &&
      latest.structureRevision !== workout.structureRevision &&
      latest.syncStatus === 'PENDING' &&
      latest.lastStructureEditSource === 'USER' &&
      !latest.syncConflict
    if (!hasNewerUnpublishedEdit) break

    workout = latest
    canonical = latest.structuredWorkout as typeof canonical
  }

  return { synced: false, sync_status: 'PENDING' }
}

export function buildManualStructureEditStatusMessage(options: {
  sync_status: ManualStructureSyncStatus
  intervals_synced: boolean
  zone_profile_rebased?: boolean
}) {
  if (options.zone_profile_rebased) {
    return 'Planned workout structure updated with current sport settings zones.'
  }

  if (options.intervals_synced) {
    return 'Planned workout structure updated and pushed to Intervals.icu.'
  }

  if (options.sync_status === 'LOCAL_ONLY') {
    return 'Planned workout structure updated locally. Publish to Intervals.icu when you are ready.'
  }

  if (options.sync_status === 'PENDING') {
    return 'Planned workout structure updated locally. Intervals.icu sync is pending — publish when ready.'
  }

  return 'Planned workout structure updated.'
}
