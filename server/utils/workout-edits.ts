/** Imported workout values the athlete can correct. A later sync leaves a corrected one alone. */
const EDITABLE_FIELDS = [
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
    (value) => value !== undefined && value !== null && value !== load
  )
  if (isLoadChanged) changed.push('tss', 'trainingLoad')

  return changed
}

/** Whether the athlete entered the stored TSS, so that no calculation may replace it, even a 0. */
export function hasEditedTss(workout: {
  tss: number | null
  manuallyEditedFields?: string[] | null
}): boolean {
  return workout.tss !== null && Boolean(workout.manuallyEditedFields?.includes('tss'))
}

/** An import's update without the values the athlete corrected on the stored workout. */
export function keepManualEdits<T extends object>(
  update: T,
  stored?: { manuallyEditedFields?: string[] | null } | null
): T {
  const edited = stored?.manuallyEditedFields
  if (!edited?.length) return update

  const kept: Record<string, unknown> = { ...(update as Record<string, unknown>) }
  for (const field of edited) Reflect.deleteProperty(kept, field)
  if (edited.includes('tss')) Reflect.deleteProperty(kept, 'tssEstimate')
  return kept as T
}
