import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { getServerSession } from '../../../../utils/session'
import { prisma } from '../../../../utils/db'
import { computeStructuredWorkoutHash } from '../../../../utils/planned-workout-structure-sync'
import { enqueuePlannedWorkoutStructureGeneration } from '../../../../utils/planned-workout-structure-trigger'
import { sportSettingsRepository } from '../../../../utils/repositories/sportSettingsRepository'
import { requeuePendingPublication } from '../../../../utils/planned-workout-manual-structure-edit'
import { resolveWorkoutTargeting } from '../../../../../trigger/utils/workout-targeting'
import { writeCanonicalPlannedWorkoutStructure } from '../../../../utils/canonical-planned-workout-write'
import { refreshStoredFuelingPlans } from '../../../../utils/nutrition/refresh-stored-fueling'
import { adaptStructuredWorkout } from '../../../../../shared/structured-workout-contract'

/** The conflict is not the one that the athlete saw when choosing. */
function conflictChangedError() {
  return createError({
    statusCode: 409,
    message: 'This workout was changed after you opened it. Reload it before you save.',
    data: { code: 'structure_changed' }
  })
}

type Resolution = 'keep_local' | 'accept_remote' | 'regenerate'

/** Resolves a persisted Intervals/local structure conflict without discarding audit data. */
export default defineEventHandler(async (event) => {
  const session = await getServerSession(event)
  if (!session?.user?.id) throw createError({ statusCode: 401, message: 'Unauthorized' })
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, message: 'Workout ID is required' })
  const body = await readBody<{
    resolution?: Resolution
    structureRevision?: number
    remoteStructureHash?: string | null
  }>(event)
  const resolution = body?.resolution
  if (!['keep_local', 'accept_remote', 'regenerate'].includes(resolution || '')) {
    throw createError({ statusCode: 400, message: 'Invalid conflict resolution' })
  }

  const workout = await prisma.plannedWorkout.findFirst({ where: { id, userId: session.user.id } })
  if (!workout) throw createError({ statusCode: 404, message: 'Workout not found' })
  if (!workout.syncConflict && resolution !== 'regenerate') {
    throw createError({ statusCode: 409, message: 'Workout has no pending remote conflict' })
  }
  // Clients that do not know these values (tabs opened before a release) omit them.
  if (
    (body.structureRevision != null && body.structureRevision !== workout.structureRevision) ||
    (body.remoteStructureHash !== undefined &&
      body.remoteStructureHash !== workout.remoteStructureHash)
  ) {
    throw conflictChangedError()
  }

  if (resolution === 'regenerate') {
    const queued = await enqueuePlannedWorkoutStructureGeneration({
      userId: session.user.id,
      plannedWorkoutId: id,
      source: 'api',
      // The conflict stays open until the new steps are saved.
      resolvedConflictHash: workout.syncConflict
        ? computeStructuredWorkoutHash(workout.pendingRemoteStructuredWorkout)
        : null
    })
    return { success: queued.status === 'queued', resolution, generation: queued, workout }
  }

  if (resolution === 'keep_local') {
    const updated = await prisma.plannedWorkout
      .update({
        // An import or an edit can change the conflict after it was read above.
        where: {
          id,
          syncConflict: true,
          structureRevision: workout.structureRevision,
          remoteStructureHash: workout.remoteStructureHash
        },
        data: {
          syncConflict: false,
          pendingRemoteStructuredWorkout: Prisma.DbNull,
          modifiedLocally: true,
          syncStatus: 'PENDING',
          structureRevision: { increment: 1 }
        }
      })
      .catch((error: any) => {
        throw error?.code === 'P2025' ? conflictChangedError() : error
      })
    // The publications that waited for this decision are for an older revision.
    await requeuePendingPublication(session.user.id, id, updated)
    return { success: true, resolution, workout: updated }
  }

  const remote = adaptStructuredWorkout(workout.pendingRemoteStructuredWorkout, {
    source: 'INTERVALS_IMPORT',
    zoneProfileSnapshot: (workout.pendingRemoteStructuredWorkout as any)?.zoneProfileSnapshot
  })
  if (!remote)
    throw createError({ statusCode: 409, message: 'Pending remote structure is invalid' })

  const sportSettings = await sportSettingsRepository.getForActivityType(
    session.user.id,
    workout.type || ''
  )
  const { targetPolicy } = resolveWorkoutTargeting(sportSettings)
  const refs = {
    ftp: Number(sportSettings?.ftp || 0),
    lthr: Number(sportSettings?.lthr || 0),
    maxHr: Number(sportSettings?.maxHr || 0),
    thresholdPace: Number(sportSettings?.thresholdPace || 0)
  }

  const write = await writeCanonicalPlannedWorkoutStructure({
    plannedWorkoutId: id,
    expectedStructureRevision: workout.structureRevision,
    expectedRemoteStructureHash: workout.remoteStructureHash,
    source: 'INTERVALS_IMPORT',
    structure: remote,
    zoneProfileSnapshot: remote.zoneProfileSnapshot,
    syncStatus: 'SYNCED',
    refs,
    fallbackOrder: targetPolicy.fallbackOrder as Array<'power' | 'heartRate' | 'pace' | 'rpe'>,
    // The accepted version brings its own duration, or else that of its steps.
    preservePlannedDuration:
      Number((workout.pendingRemoteStructuredWorkout as any)?.duration) || null,
    extra: {
      rawJson: {
        ...((workout.rawJson as any) || {}),
        acceptedRemoteStructureHash: computeStructuredWorkoutHash(remote),
        acceptedRemoteStructureAt: new Date().toISOString(),
        acceptedRemoteProvider: 'intervals'
      },
      lastRemoteStructureSeenAt: workout.lastRemoteStructureSeenAt || new Date(),
      remoteStructureHash: computeStructuredWorkoutHash(remote)
    }
  })

  if (write.stale) throw conflictChangedError()
  await refreshStoredFuelingPlans(session.user.id, [workout.date], 'PlannedWorkoutConflict')

  return { success: true, resolution, workout: write.workout }
})
