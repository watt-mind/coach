import { createError } from 'h3'
import { refuseWrite } from './ai-tools/write-refusal'
import { prisma } from './db'
import {
  createIntervalsPlannedWorkout,
  updateIntervalsPlannedWorkout,
  cleanIntervalsDescription,
  isIntervalsEventId,
  normalizeIntervalsSportType
} from './intervals'
import { linkCreatedEvent, removeReplacedPlannedWorkoutsFromIntervals } from './intervals-sync'
import { PublishLockBusyError, withPlannedWorkoutPublishLock } from './planned-workout-publish-lock'
import { plannedWorkoutPublishRepository } from './repositories/plannedWorkoutPublishRepository'
import { plannedWorkoutRepository } from './repositories/plannedWorkoutRepository'
import { savePublishedEvent } from './canonical-planned-workout-write'
import { requeuePendingPublication } from './planned-workout-manual-structure-edit'
import {
  buildPublishedEventFields,
  buildStructurePublishFields
} from './planned-workout-structure-sync'
import { buildExportOptionsFromPlannedWorkout } from './workout-export-settings'
import { importedCategory } from './planned-workout-sync-payload'
import { serializeCanonicalForIntervals } from './canonical-workout-serializer'
import {
  appendPublishStalenessWarning,
  buildPublishWarnings,
  formatSettingsStalenessPublishWarning,
  loadPlannedWorkoutPublishContext
} from './planned-workout-publish-guards'
import type { SettingsStaleness } from '../../shared/workout-settings-staleness'

const MAX_PUBLISH_ATTEMPTS = 3

export type PublishPlannedWorkoutIntervalsCode =
  | 'not_found'
  | 'no_integration'
  | 'skipped'
  | 'no_structure'
  | 'generation_in_flight'
  | 'sync_conflict'
  | 'export_blocked'
  | 'publish_in_progress'
  | 'publish_failed'

export type PublishPlannedWorkoutToIntervalsSuccess = {
  success: true
  message: string
  action: 'created' | 'updated' | 'recreated'
  workout: any
  warnings?: {
    settings_staleness?: SettingsStaleness
  }
}

export type PublishPlannedWorkoutToIntervalsFailure = {
  success: false
  code: PublishPlannedWorkoutIntervalsCode
  error: string
  diagnostics?: unknown
  settings_staleness?: SettingsStaleness
}

export type PublishPlannedWorkoutToIntervalsResult =
  PublishPlannedWorkoutToIntervalsSuccess | PublishPlannedWorkoutToIntervalsFailure

function isIntervalsNotFoundError(error: any): boolean {
  const message = String(error?.message || '')
  return message.includes('404') || message.includes('Event not found')
}

function buildIntervalsPayload(
  workout: {
    date: Date
    startTime?: string | null
    title: string
    description?: string | null
    type?: string | null
    externalId?: string | null
    category?: string | null
    durationSec?: number | null
    distanceMeters?: number | null
    tss?: number | null
    managedBy?: string | null
  },
  workoutDoc: string
) {
  const intervalsType = normalizeIntervalsSportType(workout.type)
  return {
    date: workout.date,
    startTime: workout.startTime,
    title: workout.title,
    description: cleanIntervalsDescription(workout.description || ''),
    type: intervalsType,
    category: importedCategory(workout),
    // Only a missing duration gets the default: an explicit zero stays zero
    durationSec: workout.durationSec ?? 3600,
    distanceMeters: workout.distanceMeters ?? undefined,
    tss: workout.tss ?? undefined,
    workout_doc: workoutDoc,
    managedBy: workout.managedBy
  }
}

/**
 * Returns false when the structure was edited meanwhile, so that Intervals.icu has an older one, or
 * when an import found a conflict.
 */
async function markIntervalsPublishSuccess(
  workoutId: string,
  userId: string,
  provider: string,
  externalId: string,
  structuredWorkout: unknown,
  structureRevision: number | null | undefined,
  created: boolean,
  event: unknown,
  previousEvent: unknown
): Promise<boolean> {
  const syncedAt = new Date()
  const publishFields = buildStructurePublishFields(structuredWorkout, syncedAt)
  const data = {
    externalId,
    syncStatus: 'SYNCED',
    lastSyncedAt: syncedAt,
    ...publishFields,
    ...buildPublishedEventFields(event, syncedAt, previousEvent)
  }

  // A new event and the record that Coach Watts created it are saved in one write.
  if (created) {
    await linkCreatedEvent({ id: workoutId, userId }, externalId)
  }

  let isLatest = true
  if (typeof structureRevision === 'number') {
    const mark = async () => {
      const { count } = await prisma.plannedWorkout.updateMany({
        where: { id: workoutId, userId, structureRevision, syncConflict: false },
        data
      })
      return count > 0
    }
    isLatest =
      (await mark()) || ((await savePublishedEvent(workoutId, event, syncedAt)) && (await mark()))
    if (!isLatest) {
      await prisma.plannedWorkout.updateMany({
        where: { id: workoutId, userId, syncStatus: 'LOCAL_ONLY' },
        data: { syncStatus: 'PENDING' }
      })
    }
  } else {
    await plannedWorkoutRepository.update(workoutId, userId, data)
  }

  if (!created) {
    await plannedWorkoutPublishRepository.markUpdated(workoutId, provider, externalId)
  }
  return isLatest
}

/** Publishes the workout again, because it was edited while an older structure was being sent. */
async function publishNewerRevision(
  userId: string,
  workoutId: string,
  action: PublishPlannedWorkoutToIntervalsSuccess['action'],
  attempt: number
): Promise<PublishPlannedWorkoutToIntervalsResult> {
  const result: PublishPlannedWorkoutToIntervalsResult =
    attempt < MAX_PUBLISH_ATTEMPTS
      ? await publishSavedWorkout(userId, workoutId, attempt + 1)
      : {
          success: false,
          code: 'publish_in_progress',
          error: 'This workout was changed while it was being published. Try again in a moment.'
        }
  if (result.success) return { ...result, action }
  if (attempt > 1) return result

  const latest = await prisma.plannedWorkout.findUnique({
    where: { id: workoutId },
    select: { externalId: true, structureRevision: true, syncStatus: true }
  })
  if (latest && latest.syncStatus !== 'SYNCED') {
    await requeuePendingPublication(userId, workoutId, latest)
  }
  return result
}

/** Shared Intervals.icu publish/update path for HTTP routes and chat tools. */
export async function publishPlannedWorkoutToIntervals(
  userId: string,
  workoutId: string
): Promise<PublishPlannedWorkoutToIntervalsResult> {
  try {
    return await withPlannedWorkoutPublishLock(workoutId, () =>
      publishSavedWorkout(userId, workoutId)
    )
  } catch (error) {
    if (!(error instanceof PublishLockBusyError)) throw error
    return refuseWrite<PublishPlannedWorkoutToIntervalsFailure>({
      success: false,
      code: 'publish_in_progress',
      error: error.message
    })
  }
}

async function publishSavedWorkout(
  userId: string,
  workoutId: string,
  attempt = 1
): Promise<PublishPlannedWorkoutToIntervalsResult> {
  // A later attempt can fail these checks after an earlier revision was published.
  const blocked = (result: PublishPlannedWorkoutToIntervalsFailure) =>
    attempt === 1 ? refuseWrite(result) : result
  const precondition = await loadPlannedWorkoutPublishContext(userId, workoutId)
  if (!precondition.ok) {
    return blocked({
      success: false,
      code: precondition.code,
      error: precondition.error,
      ...(precondition.settings_staleness
        ? { settings_staleness: precondition.settings_staleness }
        : {})
    })
  }

  const { workout, sportSettings, settingsStaleness } = precondition.context

  const integration = await prisma.integration.findFirst({
    where: { userId, provider: 'intervals' }
  })
  if (!integration) {
    return blocked({
      success: false,
      code: 'no_integration',
      error: 'Intervals.icu integration not found'
    })
  }

  const provider = 'intervals'
  const existingTarget = await plannedWorkoutPublishRepository.getByProvider(workoutId, provider)
  const existingExternalId =
    existingTarget?.externalId && isIntervalsEventId(existingTarget.externalId)
      ? existingTarget.externalId
      : isIntervalsEventId(workout.externalId)
        ? workout.externalId
        : null
  const isLocal = !existingExternalId

  let workoutDoc = ''
  try {
    if (workout.structuredWorkout) {
      const exportBase = buildExportOptionsFromPlannedWorkout(workout, sportSettings)
      workoutDoc = serializeCanonicalForIntervals({
        ...exportBase,
        structure: workout.structuredWorkout,
        liveSportSettings: sportSettings,
        liveUserFtp: workout.user?.ftp
      })
    }
  } catch (error: any) {
    return blocked({
      success: false,
      code: 'export_blocked',
      error: error?.message || 'Workout cannot be exported to Intervals.icu.',
      diagnostics: error?.data?.issues || error?.data?.diagnostics,
      settings_staleness: settingsStaleness.stale ? settingsStaleness : undefined
    })
  }

  const payload = buildIntervalsPayload(workout, workoutDoc)
  let createdEventId: string | undefined

  try {
    let action: 'created' | 'updated' | 'recreated' = 'created'
    let message = 'Workout published to Intervals.icu.'
    let isLatest: boolean

    if (isLocal) {
      const intervalsWorkout = await createIntervalsPlannedWorkout(integration, payload)
      createdEventId = String(intervalsWorkout.id)
      isLatest = await markIntervalsPublishSuccess(
        workoutId,
        userId,
        provider,
        createdEventId,
        workout.structuredWorkout,
        workout.structureRevision,
        true,
        intervalsWorkout,
        workout.rawJson
      )
    } else {
      try {
        const intervalsWorkout = await updateIntervalsPlannedWorkout(
          integration,
          existingExternalId!,
          payload
        )
        action = 'updated'
        message = 'Workout updated on Intervals.icu.'
        isLatest = await markIntervalsPublishSuccess(
          workoutId,
          userId,
          provider,
          existingExternalId!,
          workout.structuredWorkout,
          workout.structureRevision,
          false,
          intervalsWorkout,
          workout.rawJson
        )
      } catch (updateError: any) {
        if (!isIntervalsNotFoundError(updateError)) throw updateError

        const intervalsWorkout = await createIntervalsPlannedWorkout(integration, payload)
        createdEventId = String(intervalsWorkout.id)
        action = 'recreated'
        message = 'Workout recreated on Intervals.icu.'
        isLatest = await markIntervalsPublishSuccess(
          workoutId,
          userId,
          provider,
          createdEventId,
          workout.structuredWorkout,
          workout.structureRevision,
          true,
          intervalsWorkout,
          workout.rawJson
        )
      }
    }

    if (!isLatest) return await publishNewerRevision(userId, workoutId, action, attempt)

    message = appendPublishStalenessWarning(message, settingsStaleness)

    const updatedWorkout = await prisma.plannedWorkout.findUnique({ where: { id: workoutId } })
    if (!updatedWorkout) throw new Error('Workout not found')
    const warnings = buildPublishWarnings(settingsStaleness)

    return {
      success: true,
      message,
      action,
      workout: updatedWorkout,
      ...(warnings ? { warnings } : {})
    }
  } catch (error: any) {
    const remaining = await prisma.plannedWorkout.findUnique({
      where: { id: workoutId },
      select: { id: true }
    })
    if (!remaining) {
      // The workout was deleted while it was being published: take the event back.
      if (createdEventId) {
        await removeReplacedPlannedWorkoutsFromIntervals(userId, [
          { id: workoutId, externalId: createdEventId }
        ])
      }
      return { success: false, code: 'not_found', error: 'Workout not found' }
    }

    await plannedWorkoutPublishRepository.upsert(workoutId, provider, {
      status: 'FAILED',
      error: error?.message || 'Failed to publish to Intervals.icu.'
    })
    return {
      success: false,
      code: 'publish_failed',
      error: error?.message || 'Failed to publish to Intervals.icu.',
      settings_staleness: settingsStaleness.stale ? settingsStaleness : undefined
    }
  }
}

export function throwPublishPlannedWorkoutHttpError(
  result: PublishPlannedWorkoutToIntervalsFailure
): never {
  const statusByCode: Record<PublishPlannedWorkoutIntervalsCode, number> = {
    not_found: 404,
    no_integration: 400,
    skipped: 409,
    no_structure: 422,
    generation_in_flight: 409,
    sync_conflict: 409,
    export_blocked: 422,
    publish_in_progress: 409,
    publish_failed: 500
  }

  throw createError({
    statusCode: statusByCode[result.code] || 500,
    message: result.error,
    data: {
      code: result.code,
      diagnostics: result.diagnostics,
      settings_staleness: result.settings_staleness
    }
  })
}

export function throwPublishPreconditionHttpError(
  code:
    | PublishPlannedWorkoutIntervalsCode
    | 'not_found'
    | 'skipped'
    | 'no_structure'
    | 'generation_in_flight'
    | 'sync_conflict',
  error: string,
  data?: Partial<PublishPlannedWorkoutToIntervalsFailure>
): never {
  throwPublishPlannedWorkoutHttpError({
    success: false,
    code: code as PublishPlannedWorkoutIntervalsCode,
    error,
    ...data
  })
}
