import { createError } from 'h3'

// Far above what anyone eats: they only stop typing mistakes
export const MAX_FOOD_KCAL = 20000
export const MAX_FOOD_GRAMS = 5000
export const MAX_DAY_KCAL = 50000
export const MAX_DAY_GRAMS = 10000

const GRAM_FIELDS = ['protein', 'carbs', 'fat', 'fiber', 'sugar']
const NON_NEGATIVE_FIELDS = ['calories', ...GRAM_FIELDS, 'water_ml', 'waterMl', 'fluidMl']

/** A stored value above the limit can be kept or lowered, so that its entry stays editable. */
function isTooHigh(values: any, stored: any, field: string, max: number) {
  const value = Number(values?.[field])
  return value > max && !(value <= Number(stored?.[field]))
}

function assertWithin(
  values: unknown,
  stored: unknown,
  kcal: { max: number; message: string },
  grams: { max: number; message: string }
) {
  if (isTooHigh(values, stored, 'calories', kcal.max)) {
    throw createError({ statusCode: 400, message: kcal.message })
  }
  if (GRAM_FIELDS.some((field) => isTooHigh(values, stored, field, grams.max))) {
    throw createError({ statusCode: 400, message: grams.message })
  }
}

export function assertPlausibleFood(item: unknown, stored?: unknown) {
  // As with the upper limits, a stored negative value can be kept or raised
  const isNegative = (field: string) => {
    const value = Number((item as any)?.[field])
    return value < 0 && !(value >= Number((stored as any)?.[field]))
  }
  if (NON_NEGATIVE_FIELDS.some(isNegative)) {
    throw createError({ statusCode: 400, message: 'Food values cannot be negative.' })
  }
  assertWithin(
    item,
    stored,
    { max: MAX_FOOD_KCAL, message: 'One food cannot have more than 20,000 kcal.' },
    {
      max: MAX_FOOD_GRAMS,
      message: 'One food cannot have more than 5,000 g of protein, carbs, fat, fiber or sugar.'
    }
  )
}

export function assertPlausibleDay(totals: unknown, stored?: unknown) {
  assertWithin(
    totals,
    stored,
    { max: MAX_DAY_KCAL, message: 'One day cannot have more than 50,000 kcal.' },
    {
      max: MAX_DAY_GRAMS,
      message: 'One day cannot have more than 10,000 g of protein, carbs or fat.'
    }
  )
}
