import { createError } from 'h3'

/**
 * Refuses to move an activity whose link changed since the athlete saw it. Without an expectation,
 * as older clients send it, the activity is moved. Check the activity as the transaction read it.
 */
export function assertExpectedLink(
  linked: string | null,
  plannedWorkoutId: string,
  expected: { expectUnlinked?: unknown; expectedPlannedWorkoutId?: unknown }
) {
  if (linked === plannedWorkoutId) return
  if (
    (expected.expectUnlinked && linked) ||
    (expected.expectedPlannedWorkoutId && linked !== expected.expectedPlannedWorkoutId)
  ) {
    throw createError({
      statusCode: 409,
      message: 'This workout was linked to another planned workout in the meantime.'
    })
  }
}
