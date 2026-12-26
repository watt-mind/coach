/** Rest days and notes take no time and have nothing to publish. */
export function hasNoDuration(workout: { type?: string | null; category?: string | null }) {
  return [workout.type, workout.category].some((kind) => kind === 'Rest' || kind === 'Note')
}
