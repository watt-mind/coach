import { z } from 'zod'
import { parseQuantity } from '../../../shared/meal-share'

// mealJson flows untouched into grocery aggregation, dashboards, and reconciliation, so the
// shape is validated here while unknown extra fields still pass through.
const numberLike = z.union([z.number(), z.string()])

const ingredientSchema = z
  .object({
    item: z.string().optional(),
    name: z.string().optional(),
    quantity: numberLike.nullish(),
    unit: z.string().nullish(),
    category: z.string().nullish()
  })
  .passthrough()

export const planMealSchema = z
  .object({
    title: z.string().optional(),
    name: z.string().optional(),
    totals: z
      .object({
        carbs: numberLike.nullish(),
        protein: numberLike.nullish(),
        kcal: numberLike.nullish(),
        calories: numberLike.nullish(),
        fat: numberLike.nullish()
      })
      .passthrough()
      .optional(),
    ingredients: z.array(ingredientSchema).optional()
  })
  .passthrough()

/** Whether a meal from the chat model has a name and at least one readable nutrition value. */
export function isUsablePlanMeal(meal: unknown) {
  const parsed = planMealSchema.safeParse(meal)
  if (!parsed.success) return false
  const { title, name, totals, ...rest } = parsed.data as Record<string, any>
  const values = { ...rest, ...totals }
  return (
    !!(title?.trim() || name?.trim()) &&
    (['kcal', 'calories'].some((field) => parseQuantity(values[field], 'kcal') !== null) ||
      ['carbs', 'protein', 'fat'].some((field) => parseQuantity(values[field], 'g') !== null))
  )
}
