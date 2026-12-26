/**
 * The part of a recipe that belongs to one planned meal. A recipe split over several meals keeps
 * its full ingredient list on each of them.
 */
export function mealShare(meal: { allocation?: { ratio?: unknown } | null } | null | undefined) {
  const ratio = meal?.allocation?.ratio
  return typeof ratio === 'number' && Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : 1
}

/** The amount of an ingredient this meal needs. Amounts written as words stay as they are. */
export function mealIngredientQuantity(
  meal: Parameters<typeof mealShare>[0],
  ingredient: { quantity?: unknown }
) {
  const share = mealShare(meal)
  const quantity = Number(ingredient.quantity)
  if (share === 1 || !ingredient.quantity || !Number.isFinite(quantity)) return ingredient.quantity
  return Math.round(quantity * share * 10) / 10
}
