import { z } from 'zod'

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
