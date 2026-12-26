export const ENDED_PLAN_STATUSES = ['ABANDONED', 'ARCHIVED'] as const

/** Ending a plan clears its future workouts, so nothing may be generated for it afterwards. */
export function hasPlanEnded(status: string): boolean {
  return (ENDED_PLAN_STATUSES as readonly string[]).includes(status)
}
