import { getSessionRpe, hasEditedTss } from '../../shared/training-load'

// The choice belongs to the transferred plan. All other edits belong to the receiving workout.
export function transferredPlanEdits(fields: string[] = [], manual: boolean) {
  if (fields.includes('plannedWorkoutId') === manual) return {}
  return {
    manuallyEditedFields: manual
      ? [...fields, 'plannedWorkoutId']
      : fields.filter((field) => field !== 'plannedWorkoutId')
  }
}

/** Imported workout values the athlete can correct. A later sync leaves a corrected one alone. */
export const EDITABLE_FIELDS = [
  'title',
  'type',
  'date',
  'description',
  'durationSec',
  'distanceMeters',
  'elevationGain',
  'calories'
] as const

/** The names of the fields that an edit really changes; editors send the others back too. */
export function changedWorkoutFields(current: any, update: Record<string, any>): string[] {
  // The editor shows zero and nothing alike, and drops the seconds of the start time.
  const comparable = (field: string, value: any) => {
    if (field === 'date') return value ? Math.floor(new Date(value).getTime() / 60000) : null
    return value || null
  }
  const changed: string[] = EDITABLE_FIELDS.filter(
    (field) =>
      update[field] !== undefined &&
      comparable(field, update[field]) !== comparable(field, current[field])
  )

  // The editor has one load field and sends it as both. An emptied one is not a correction.
  const load = current.tss ?? current.trainingLoad ?? null
  const isLoadChanged = [update.tss, update.trainingLoad].some(
    (value) => value != null && (value !== load || (value === 0 && !hasEditedTss(current)))
  )
  if (isLoadChanged) changed.push('tss', 'trainingLoad')

  return changed
}

export { hasEditedTss }

/**
 * Whether the TSS is only the rough estimate from duration and heart rate, which any other value
 * beats. A later provider value can coincide with the old estimate.
 */
export function isEstimatedTSS(workout: {
  tss?: number | null
  tssEstimate?: number | null
  trainingLoad?: number | null
  source?: string
  rawJson?: unknown
}): boolean {
  if (!workout.tss || workout.tss !== workout.tssEstimate) return false
  if (workout.trainingLoad === workout.tss) return false
  const raw = workout.rawJson as Record<string, unknown> | null
  return !(workout.source === 'intervals' && raw?.tss === workout.tss)
}

/**
 * Among the edited fields while a load of our own still has to follow a corrected value. The load
 * is marked as an estimate with it, so that one which a provider sends since then is not replaced.
 */
export const PENDING_LOAD = 'pendingLoad'

/** Among the edited fields of a workout that the athlete chose to show instead of its copies. */
export const CHOSEN_COPY = 'chosenCopy'

/** Whether an edit was saved, but the calculation of the load that follows it never ended. */
export function isLoadPending(
  workout: Parameters<typeof isEstimatedTSS>[0] & { manuallyEditedFields?: string[] | null }
): boolean {
  return Boolean(workout.manuallyEditedFields?.includes(PENDING_LOAD)) && isEstimatedTSS(workout)
}

/** The stored values that `keepManualEdits` needs to keep the session-RPE load and speed in step. */
export const EFFORT_SELECT = {
  rpe: true,
  durationSec: true,
  distanceMeters: true,
  averageSpeed: true
} as const

type StoredEffort = {
  rpe?: number | null
  durationSec?: number
  sessionRpe?: number | null
  distanceMeters?: number | null
  averageSpeed?: number | null
}

/** The session-RPE load follows a new effort or duration that comes without one. */
function withSessionRpe<T extends object>(update: T, stored?: StoredEffort | null): T {
  const { sessionRpe, ...sent } = update as StoredEffort
  if (sessionRpe !== undefined || stored?.sessionRpe == null) return update

  const rpe = sent.rpe === undefined ? stored.rpe : sent.rpe
  const durationSec = sent.durationSec ?? stored.durationSec
  const isRerated = (rpe ?? null) !== (stored.rpe ?? null)
  if (!isRerated && durationSec === stored.durationSec) return update

  const load = getSessionRpe(rpe, durationSec ?? 0)
  // Without an effort, a new duration says nothing about the load of the provider
  return load !== null || isRerated ? { ...update, sessionRpe: load } : update
}

/**
 * An import's update without the values the athlete corrected on the stored workout, and with the
 * session-RPE load that belongs to its values.
 */
export function keepManualEdits<T extends object>(
  update: T,
  stored?: (StoredEffort & { manuallyEditedFields?: string[] | null }) | null
): T {
  const edited = stored?.manuallyEditedFields
  if (!edited?.length) return withSessionRpe(update, stored)

  const kept: Record<string, unknown> = { ...(update as Record<string, unknown>) }
  for (const field of edited) Reflect.deleteProperty(kept, field)
  if (edited.includes('tss')) Reflect.deleteProperty(kept, 'tssEstimate')

  // It follows the corrected value and the one that the import can still change.
  if (edited.includes('distanceMeters') || edited.includes('durationSec')) {
    const speed = kept.averageSpeed || stored!.averageSpeed
    Reflect.deleteProperty(kept, 'averageSpeed')
    const meters = kept.distanceMeters === undefined ? stored!.distanceMeters : kept.distanceMeters
    const seconds = kept.durationSec ?? stored!.durationSec
    const isUpdated = kept.distanceMeters !== undefined || kept.durationSec !== undefined
    if (speed && isUpdated && meters !== undefined && seconds !== undefined) {
      kept.averageSpeed =
        Number(meters) > 0 && Number(seconds) > 0 ? Number(meters) / Number(seconds) : null
    }
  }

  // The athlete can't enter the session-RPE load itself: an edited one was derived from effort and
  // duration, so it follows both, whichever side each one comes from.
  if (['rpe', 'durationSec', 'sessionRpe'].some((field) => edited.includes(field))) {
    const rpe = (kept.rpe === undefined ? stored!.rpe : kept.rpe) as number | null | undefined
    const durationSec = (kept.durationSec ?? stored!.durationSec) as number | undefined
    const load = getSessionRpe(rpe, durationSec ?? 0)
    if (load !== null) kept.sessionRpe = load
    else if (kept.rpe === null)
      kept.sessionRpe = (update as { sessionRpe?: number | null }).sessionRpe ?? null
  }
  return withSessionRpe(kept as T, stored)
}
