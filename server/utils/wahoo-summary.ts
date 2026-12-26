import { calculateWorkoutStress } from './calculate-workout-stress'
import { workoutRepository } from './repositories/workoutRepository'
import { normalizeWahooWorkout } from './wahoo'
import { buildWahooSummaryUpdate, restoreWahooIdentity } from './wahoo-identity'

/** Stores a Wahoo workout from its summary alone, for one without a FIT file that can be read. */
export async function saveWahooSummary(
  userId: string,
  workout: Parameters<typeof normalizeWahooWorkout>[0]
) {
  const normalized = normalizeWahooWorkout(workout, userId)
  const stored = await restoreWahooIdentity(userId, normalized.externalId)

  const saved = await workoutRepository.upsert(
    userId,
    'wahoo',
    normalized.externalId,
    normalized as any,
    (await buildWahooSummaryUpdate(userId, normalized, Boolean(stored?.fitFile))) as any
  )

  try {
    await calculateWorkoutStress(saved.record.id, userId)
  } catch (error) {
    console.error(`Failed to calculate workout stress for ${saved.record.id}:`, error)
  }
  return { ...saved, externalId: normalized.externalId }
}
