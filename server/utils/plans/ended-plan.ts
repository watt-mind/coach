/** Ending a plan clears its future workouts, so nothing may be generated for it afterwards. */
export function hasPlanEnded(status: string): boolean {
  return status === 'ABANDONED' || status === 'ARCHIVED'
}
