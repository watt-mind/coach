import type { Nutrition, Prisma } from '@prisma/client'
import {
  CONCURRENT_UPDATE_CONFLICT,
  nutritionRepository
} from '../repositories/nutritionRepository'
import { applyCanonicalNutritionTargets } from './canonical-targets'
import { appliedUploads, deletedEntries, withAppliedUploads } from './synced-day'

const MAX_ATTEMPTS = 3

const GOAL_FIELDS = ['caloriesGoal', 'proteinGoal', 'carbsGoal', 'fatGoal'] as const

/**
 * A provider's goals never replace a locked day's goals or a fueling plan's, and a goal the
 * provider does not have is kept.
 */
function keepStoredGoals(incoming: Record<string, any>, existing: Nutrition) {
  const planned = applyCanonicalNutritionTargets(existing)
  const keepStored = existing.isManualLock || !!existing.fuelingPlan
  const stored = existing.isManualLock ? existing : planned

  return Object.fromEntries(
    GOAL_FIELDS.map((field) => [
      field,
      keepStored ? stored[field] : (incoming[field] ?? existing[field])
    ])
  )
}

/**
 * Saves an imported day. A write made since the day was read, such as food added in the app, is
 * never overwritten: the day is read again and the import merged into it anew.
 */
export async function saveImportedNutritionDay(
  userId: string,
  date: Date,
  merge: (existing: Nutrition | null) => Record<string, any>
) {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const existing = await nutritionRepository.getByDate(userId, date)
    const { userId: _userId, date: _date, sourcePrecedence, ...merged } = merge(existing)
    if (merged.rawJson) {
      merged.rawJson = withAppliedUploads(merged.rawJson, appliedUploads(existing?.rawJson))
      const deleted = deletedEntries(existing?.rawJson)
      if (deleted.length) merged.rawJson = { ...merged.rawJson, deletedEntries: deleted }
    }

    const saved = await nutritionRepository.saveWithVersionCheck(
      userId,
      date,
      existing,
      (existing
        ? { ...merged, ...keepStoredGoals(merged, existing) }
        : merged) as Prisma.NutritionUncheckedUpdateInput,
      // A fueling plan stays the source of its day
      existing?.fuelingPlan ? existing.sourcePrecedence : sourcePrecedence
    )
    if (saved !== CONCURRENT_UPDATE_CONFLICT) return saved
  }

  throw new Error('The nutrition day kept changing during the import')
}
