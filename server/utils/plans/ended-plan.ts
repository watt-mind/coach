import { createError } from 'h3'

export const ENDED_PLAN_STATUSES = ['ABANDONED', 'ARCHIVED'] as const

/** Ending a plan clears its future workouts, so nothing may be generated for it afterwards. */
export function hasPlanEnded(status: string): boolean {
  return (ENDED_PLAN_STATUSES as readonly string[]).includes(status)
}

/** The last sessions of an ended plan stay until the next plan starts, and must not move into it. */
export function assertPlanEditable(plan: { status: string; isTemplate?: boolean | null }) {
  if (plan.isTemplate || !hasPlanEnded(plan.status)) return
  throw createError({
    statusCode: 409,
    message: 'This plan has ended, so its timeline can no longer be changed.'
  })
}
