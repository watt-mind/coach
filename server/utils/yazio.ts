import { Yazio } from 'yazio'
import { scaleNutrient } from '../../shared/food-portion'
import type { Integration } from '@prisma/client'
import { prisma } from './db'
import {
  decryptCredential,
  encryptCredential,
  isEncryptedCredential
} from './credential-encryption'
import { getProfileForItem } from './nutrition-domain/absorption'
import { withCorrectedFields } from './nutrition/items'
import {
  deletedImports,
  isImportReplaced,
  keepIndependentTotals,
  withoutReplacedFoods,
  withStatedTotals
} from './nutrition/synced-day'
import {
  beyondYazioFoods,
  dayTotals,
  hasAssumedWater,
  isHydrationLikeItem,
  isStated,
  mergeSyncedWaterMl,
  recalculateNutritionTotals,
  statedTotalsOf
} from './nutrition/totals'
import { roundOptionalInt } from './number'

export interface YazioDailySummary {
  steps?: number
  activity_energy?: number
  consume_activity_energy?: boolean
  water_intake?: number
  goals?: {
    'energy.energy'?: number
    'nutrient.carb'?: number
    'nutrient.fat'?: number
    'nutrient.protein'?: number
    'activity.step'?: number
    'bodyvalue.weight'?: number
    water?: number
  }
  units?: any
  meals?: any
  user_stats?: any
}

export interface YazioConsumedItem {
  type: string
  date: string
  serving: string | null
  amount: number
  id: string
  product_id: string
  serving_quantity: number | null
  daytime: 'breakfast' | 'lunch' | 'dinner' | 'snack'
}

export interface YazioSimpleProduct {
  id: string
  date: string
  name: string
  type: string
  daytime: 'breakfast' | 'lunch' | 'dinner' | 'snack'
  nutrients?: any
  is_ai_generated?: boolean
}

export interface YazioRecipePortion {
  id: string
  date: string
  type?: string
  daytime: 'breakfast' | 'lunch' | 'dinner' | 'snack'
  name?: string
  recipe_name?: string
  title?: string
  serving?: string | null
  amount?: number | null
  serving_quantity?: number | null
  portion_count?: number | null
  nutrients?: Record<string, number> | null
  recipe?: {
    name?: string
    nutrients?: Record<string, number> | null
  } | null
}

export interface YazioConsumedItemsResponse {
  products: YazioConsumedItem[]
  recipe_portions: YazioRecipePortion[]
  simple_products: YazioSimpleProduct[]
}

type MealGroupKey = 'breakfast' | 'lunch' | 'dinner' | 'snacks'
type MacroTotals = ReturnType<typeof extractMacroFields>
const MEAL_KEYS: MealGroupKey[] = ['breakfast', 'lunch', 'dinner', 'snacks']

function getMealGroupKey(daytime: string | null | undefined): MealGroupKey {
  const normalized = String(daytime || '')
    .toLowerCase()
    .trim()
  if (normalized === 'breakfast' || normalized === 'lunch' || normalized === 'dinner') {
    return normalized
  }
  return 'snacks'
}

function asItemArray(value: unknown): any[] {
  return Array.isArray(value) ? value : []
}

function getYazioIdentity(item: any): string | null {
  if (!item || typeof item !== 'object') return null
  if (typeof item.id === 'string' && item.id.length > 0) return `id:${item.id}`
  return null
}

function hasOwn<T extends string>(value: unknown, key: T): value is Record<T, unknown> {
  return !!value && typeof value === 'object' && key in value
}

function isLikelyYazioItem(item: any, incomingIdentities: Set<string>): boolean {
  if (!item || typeof item !== 'object' || isImportReplaced(item)) return false
  if (item.source === 'yazio') return true

  const identity = getYazioIdentity(item)
  if (identity && incomingIdentities.has(identity)) return true

  return (
    hasOwn(item, 'daytime') ||
    hasOwn(item, 'product_id') ||
    hasOwn(item, 'serving_quantity') ||
    item.type === 'product' ||
    item.type === 'simple_product' ||
    item.type === 'recipe_portion'
  )
}

function isFluidLikeUnit(unit: unknown): boolean {
  const normalized = String(unit || '')
    .toLowerCase()
    .trim()

  return (
    normalized === 'ml' ||
    normalized === 'l' ||
    normalized === 'liter' ||
    normalized === 'liters' ||
    normalized === 'litre' ||
    normalized === 'litres' ||
    normalized === 'milliliter' ||
    normalized === 'milliliters' ||
    normalized === 'millilitre' ||
    normalized === 'millilitres' ||
    normalized === 'oz' ||
    normalized === 'fl oz' ||
    normalized === 'floz' ||
    normalized === 'ounce' ||
    normalized === 'ounces'
  )
}

function toFiniteNumber(value: unknown): number | null {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

function getNutrientValue(
  nutrients: Record<string, number> | null | undefined,
  key: string,
  fallbacks: string[] = []
): number {
  if (!nutrients) return 0
  const keys = [key, ...fallbacks]

  for (const candidate of keys) {
    const value = nutrients[candidate]
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value
    }
  }

  return 0
}

function extractMacroFields(nutrients: Record<string, number> | null | undefined) {
  return {
    calories: getNutrientValue(nutrients, 'energy.energy'),
    protein: getNutrientValue(nutrients, 'nutrient.protein'),
    carbs: getNutrientValue(nutrients, 'nutrient.carb'),
    fat: getNutrientValue(nutrients, 'nutrient.fat'),
    fiber: getNutrientValue(nutrients, 'nutrient.fiber', ['nutrient.dietaryfiber']),
    sugar: getNutrientValue(nutrients, 'nutrient.sugar')
  }
}

const NUTRIENT_KEYS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar'] as const

function emptyMacroTotals(): MacroTotals {
  return {
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    fiber: 0,
    sugar: 0
  }
}

function addMacroTotals(target: MacroTotals, source: Partial<MacroTotals>) {
  target.calories += source.calories || 0
  target.protein += source.protein || 0
  target.carbs += source.carbs || 0
  target.fat += source.fat || 0
  target.fiber += source.fiber || 0
  target.sugar += source.sugar || 0
}

function subtractMacroTotals(total: MacroTotals, used: MacroTotals): MacroTotals {
  return {
    calories: Math.max(0, total.calories - used.calories),
    protein: Math.max(0, total.protein - used.protein),
    carbs: Math.max(0, total.carbs - used.carbs),
    fat: Math.max(0, total.fat - used.fat),
    fiber: Math.max(0, total.fiber - used.fiber),
    sugar: Math.max(0, total.sugar - used.sugar)
  }
}

function hasMeaningfulMacros(macros: MacroTotals): boolean {
  return Object.values(macros).some((value) => value > 0)
}

function getMealSummaryMacros(summaryMeals: any, mealTime: MealGroupKey): MacroTotals {
  const mealSummaryKey = mealTime === 'snacks' ? 'snack' : mealTime
  return extractMacroFields(summaryMeals?.[mealSummaryKey]?.nutrients || null)
}

/** The number of portions eaten, which can be a fraction of one. */
function getRecipePortionWeight(item: YazioRecipePortion): number {
  const counts = [item.portion_count, item.amount, item.serving_quantity]
  return counts.find((count): count is number => Number.isFinite(count) && Number(count) > 0) ?? 1
}

/** Throws an error that can be shown to the athlete when the password cannot be decrypted. */
export function getYazioPassword(integration: Pick<Integration, 'refreshToken'>): string {
  try {
    return decryptCredential(integration.refreshToken!)
  } catch {
    throw new Error('Stored Yazio credentials can no longer be read. Please reconnect Yazio.')
  }
}

/** Encrypt a password stored before encryption, unless the athlete changed it meanwhile. */
export async function encryptLegacyYazioPassword(
  integration: Pick<Integration, 'id' | 'refreshToken'>
) {
  const stored = integration.refreshToken
  if (!stored || isEncryptedCredential(stored)) return
  const encrypted = encryptCredential(stored)
  if (encrypted === stored) return
  await prisma.integration.updateMany({
    where: { id: integration.id, refreshToken: stored },
    data: { refreshToken: encrypted }
  })
}

export async function createYazioClient(integration: Integration): Promise<Yazio> {
  return new Yazio({
    credentials: {
      username: integration.accessToken, // Stored in accessToken field
      password: getYazioPassword(integration) // Stored encrypted in refreshToken field
    }
  })
}

export async function fetchYazioDailySummary(
  integration: Integration,
  date: string
): Promise<YazioDailySummary> {
  const yazio = await createYazioClient(integration)
  return (await yazio.user.getDailySummary({ date })) as unknown as YazioDailySummary
}

export async function fetchYazioConsumedItems(
  integration: Integration,
  date: string
): Promise<YazioConsumedItemsResponse> {
  const yazio = await createYazioClient(integration)
  return (await yazio.user.getConsumedItems({ date })) as unknown as YazioConsumedItemsResponse
}

export async function fetchYazioProductDetails(
  integration: Integration,
  productId: string
): Promise<any> {
  const yazio = await createYazioClient(integration)
  return await yazio.products.get(productId)
}

export function mergeYazioNutritionWithExisting(
  syncedNutrition: any,
  existingNutrition: any | null
) {
  if (!existingNutrition) {
    const ofItems = recalculateNutritionTotals(syncedNutrition)
    const beyond = reportedBeyondItems(syncedNutrition)
    const totals = NUTRIENT_KEYS.map((key) => [key, ofItems[key] + beyond[key] || null])
    const { calories, ...macros } = Object.fromEntries(totals)
    return { ...syncedNutrition, ...macros, calories: roundOptionalInt(calories) }
  }

  const incomingNutrition = withoutReplacedFoods(
    syncedNutrition,
    existingNutrition,
    getYazioIdentity
  )

  const incomingIdentities = new Set<string>()
  for (const mealKey of MEAL_KEYS) {
    for (const item of asItemArray(incomingNutrition[mealKey])) {
      const identity = getYazioIdentity(item)
      if (identity) incomingIdentities.add(identity)
    }
  }

  const lastSync = lastYazioImport(existingNutrition.rawJson)
  const lastItemByIdentity = new Map<string, any>(
    MEAL_KEYS.flatMap((mealKey) => asItemArray(lastSync?.[mealKey])).flatMap((item) => {
      const identity = getYazioIdentity(item)
      return identity ? [[identity, item] as const] : []
    })
  )

  const existingYazioByIdentity = new Map<string, any>()
  const existingMealByIdentity = new Map<string, MealGroupKey>()

  for (const mealKey of MEAL_KEYS) {
    const existingItems = asItemArray(existingNutrition[mealKey])
    for (const existingItem of existingItems) {
      const identity = getYazioIdentity(existingItem)
      if (!identity || !isLikelyYazioItem(existingItem, incomingIdentities)) continue
      existingYazioByIdentity.set(identity, existingItem)
      existingMealByIdentity.set(identity, mealKey)
    }
  }

  const mergedMealItems: Record<MealGroupKey, any[]> = {
    breakfast: [],
    lunch: [],
    dinner: [],
    snacks: []
  }

  for (const mealKey of MEAL_KEYS) {
    const existingItems = asItemArray(existingNutrition[mealKey])
    const existingNonYazioItems = existingItems.filter(
      (item) => !isLikelyYazioItem(item, incomingIdentities)
    )
    const incomingItems = asItemArray(incomingNutrition[mealKey])

    mergedMealItems[mealKey].push(...existingNonYazioItems)

    for (const incomingItem of incomingItems) {
      const identity = getYazioIdentity(incomingItem)
      const existing = identity ? existingYazioByIdentity.get(identity) : null

      if (!existing) {
        mergedMealItems[mealKey].push(incomingItem)
        continue
      }

      const existingLoggedAt =
        typeof existing.logged_at === 'string' && existing.logged_at.length > 0
          ? existing.logged_at
          : null
      const incomingLoggedAt =
        typeof incomingItem.logged_at === 'string' && incomingItem.logged_at.length > 0
          ? incomingItem.logged_at
          : null
      // Items stored before the marks existed do not tell who changed them. Taking a difference as
      // the athlete's own correction can miss one made in Yazio, but never undoes one made here.
      const preserveManualLoggedAt =
        !!existingLoggedAt &&
        !!incomingLoggedAt &&
        existingLoggedAt !== incomingLoggedAt &&
        existing.yazioTimeDerived !== true

      const existingWaterMl = toFiniteNumber(existing.water_ml)
      const incomingWaterMl = toFiniteNumber(incomingItem.water_ml)
      const existingFluidMl = toFiniteNumber(existing.fluidMl)
      const incomingFluidMl = toFiniteNumber(incomingItem.fluidMl)
      const isDrink =
        existing.entryType === 'HYDRATION' ||
        isFluidLikeUnit(existing.unit) ||
        (existingWaterMl ?? 0) > 0 ||
        (existingFluidMl ?? 0) > 0 ||
        (toFiniteNumber(existing.hydrationContributionMl) ?? 0) > 0

      // Amount, nutrients and fluid are one measurement: all of them are the athlete's or Yazio's
      const lastItem = identity ? lastItemByIdentity.get(identity) : null
      const before = toFiniteNumber((lastItem ?? incomingItem).amount)
      const isCorrected = before !== null && toFiniteNumber(existing.amount) !== before
      const changedInYazio =
        !isCorrected && !!lastItem && toFiniteNumber(incomingItem.amount) !== before
      const preserveFluidOverride = isDrink && !changedInYazio
      // A portion of solid food can be corrected too. Without an amount there is none to keep.
      const preservePortion =
        preserveFluidOverride || (isCorrected && (toFiniteNumber(existing.amount) ?? 0) > 0)

      const mergedItem: any = {
        ...withCorrectedFields(incomingItem, existing),
        id: existing.id || incomingItem.id,
        ...(preserveManualLoggedAt || existing.yazioTimeDerived === false
          ? { logged_at: existing.logged_at, yazioTimeDerived: false }
          : {}),
        ...(existing.coveredByHydrationTotal ? { coveredByHydrationTotal: true } : {}),
        ...(existing.mealChosen ? { mealChosen: true } : {})
      }

      if (preservePortion && isCorrected) {
        const fields = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar']
        // Corrected while the product could not be looked up: its figures arrive only now
        const hadNoFigures =
          existing.unresolved_product && fields.every((field) => !Number(existing[field]))
        const factor = Number(existing.amount) / Number(incomingItem.amount)
        for (const field of fields) {
          if (hadNoFigures && factor > 0 && Number.isFinite(factor)) {
            mergedItem[field] = scaleNutrient(Number(incomingItem[field]) || 0, factor)
          } else if (existing[field] !== undefined) mergedItem[field] = existing[field]
        }
      }

      if (preservePortion) {
        if (existing.unit !== undefined) mergedItem.unit = existing.unit
        if (existing.quantity !== undefined) mergedItem.quantity = existing.quantity
        if (existing.amount !== undefined) mergedItem.amount = existing.amount
        if (existing.entryType !== undefined) mergedItem.entryType = existing.entryType
      }

      if (preserveFluidOverride) {
        if (
          existing.water_ml !== undefined &&
          ((incomingWaterMl ?? 0) === 0 || incomingItem.unit === 'g')
        ) {
          mergedItem.water_ml = existing.water_ml
        }
        if (existing.fluidMl !== undefined && (incomingFluidMl ?? 0) === 0) {
          mergedItem.fluidMl = existing.fluidMl
        }
        if (existing.hydrationFactor !== undefined) {
          mergedItem.hydrationFactor = existing.hydrationFactor
        }
        if (existing.hydrationContributionMl !== undefined) {
          mergedItem.hydrationContributionMl = existing.hydrationContributionMl
        }
      }

      // Set back to what Yazio says for the same portion, it is no correction any more
      const corrected = ((existing.correctedNutrients ?? []) as (keyof MacroTotals)[]).filter(
        (field) =>
          (Number(existing[field]) || 0) !== (Number(incomingItem[field]) || 0) ||
          toFiniteNumber(existing.amount) !== toFiniteNumber(incomingItem.amount)
      )
      if (corrected.length) {
        mergedItem.correctedNutrients = corrected
        // Another amount in Yazio: the athlete's figures are brought to it
        const factor = Number(mergedItem.amount) / Number(existing.amount)
        for (const field of corrected) {
          mergedItem[field] =
            factor > 0 && factor !== 1 && Number.isFinite(factor)
              ? scaleNutrient(Number(existing[field]) || 0, factor)
              : existing[field]
        }
      }

      const existingMeal = identity ? existingMealByIdentity.get(identity) : null
      const preserveManualMeal =
        !!existingMeal &&
        (existing.yazioMealDerived === false ||
          (existing.yazioMealDerived == null && existingMeal !== mealKey))
      if (preserveManualMeal) mergedItem.yazioMealDerived = false
      const targetMealKey = preserveManualMeal ? existingMeal : mealKey
      mergedMealItems[targetMealKey].push(mergedItem)
    }
  }

  const mergedMeals: Record<MealGroupKey, any[] | null> = {
    breakfast: mergedMealItems.breakfast.length ? mergedMealItems.breakfast : null,
    lunch: mergedMealItems.lunch.length ? mergedMealItems.lunch : null,
    dinner: mergedMealItems.dinner.length ? mergedMealItems.dinner : null,
    snacks: mergedMealItems.snacks.length ? mergedMealItems.snacks : null
  }

  const mergedNutrition = {
    ...incomingNutrition,
    ...mergedMeals
  }
  const totals = recalculateNutritionTotals(mergedNutrition)
  const ofItems = { ...totals }

  // What the athlete replaced or deleted here takes the figures about it along
  const isAllGone = countItems(syncedNutrition) > 0 && countItems(incomingNutrition) === 0
  const beyond = isAllGone ? emptyMacroTotals() : reportedBeyondItems(incomingNutrition)
  for (const key of NUTRIENT_KEYS) totals[key] += beyond[key]

  // What Yazio reported beyond its items last time is worked out anew
  const { apps: formerApps, floors } = statedTotalsOf(existingNutrition)
  const { yazio: _last, ...apps } = formerApps
  const stated = { apps, floors }
  const independent = keepIndependentTotals(totals, {
    stored: existingNutrition,
    merged: mergedMeals,
    lastSync,
    stated,
    isSynced: (item) => isLikelyYazioItem(item, incomingIdentities),
    identityOf: getYazioIdentity
  })
  Object.assign(totals, independent.kept)

  const deleted = deletedImports(existingNutrition.rawJson)
  const waterMl = mergeWaterMl(incomingNutrition.waterMl ?? null, mergedMeals)

  const beyondItems = Object.fromEntries(
    NUTRIENT_KEYS.filter((key) => totals[key] > ofItems[key] && isStated(stated, key)).map(
      (key) => [key, beyondYazioFoods(mergedMeals, totals[key] - ofItems[key])]
    )
  )
  const notes = { apps: { ...apps, yazio: beyondItems }, floors }
  const rawJson = withStatedTotals(
    {
      ...incomingNutrition.rawJson,
      ...(independent.record ? { independentTotals: independent.record } : {}),
      ...(deleted.length ? { deletedImports: deleted } : {})
    },
    notes
  )
  const noted = dayTotals({ ...mergedMeals, rawJson }, notes)
  for (const key of NUTRIENT_KEYS) {
    if (isStated(notes, key)) totals[key] = noted[key]
  }

  return {
    ...mergedNutrition,
    rawJson,
    calories: roundOptionalInt(totals.calories),
    protein: totals.protein,
    carbs: totals.carbs,
    fat: totals.fat,
    fiber: totals.fiber,
    sugar: totals.sugar,
    waterMl: isStated(notes, 'waterMl') ? noted.waterMl : waterMl
  }
}

const countItems = (nutrition: any) =>
  MEAL_KEYS.reduce((count, mealKey) => count + asItemArray(nutrition[mealKey]).length, 0)

/**
 * What Yazio reports for a day beyond the values of its foods, for example because a product could
 * not be looked up. One unit can be rounding.
 */
function reportedBeyondItems(nutrition: any): MacroTotals {
  const ofItems = recalculateNutritionTotals(nutrition)
  const beyond = emptyMacroTotals()
  for (const key of NUTRIENT_KEYS) {
    const difference = (nutrition[key] ?? 0) - ofItems[key]
    if (difference > 1) beyond[key] = difference
  }
  return beyond
}

function lastYazioImport(rawJson: any) {
  return rawJson?.summary && Array.isArray(rawJson.items?.products)
    ? normalizeYazioData(rawJson.summary, rawJson.items, '', '1970-01-01')
    : null
}

// Without any fluid or food logged here, Yazio's total is taken as it is
function mergeWaterMl(
  yazioWaterMl: number | null,
  meals: Record<MealGroupKey, any[] | null>
): number | null {
  const hasOwnWater = Object.values(meals).some((meal) =>
    meal?.some((item) => isHydrationLikeItem(item) || hasAssumedWater(item))
  )
  return hasOwnWater ? mergeSyncedWaterMl(yazioWaterMl, meals) : yazioWaterMl
}

export function hasStoredYazioData(nutrition: any): boolean {
  return (
    nutrition?.rawJson?.summary?.water_intake > 0 ||
    MEAL_KEYS.some((mealKey) =>
      asItemArray(nutrition?.[mealKey]).some((item) => isLikelyYazioItem(item, new Set()))
    )
  )
}

export function hasUnresolvedYazioItems(nutrition: any): boolean {
  return MEAL_KEYS.some((mealKey) =>
    asItemArray(nutrition?.[mealKey]).some((item) => item?.unresolved_product)
  )
}

export function findUnresolvedYazioProductIds(nutrition: any): string[] {
  return MEAL_KEYS.flatMap((mealKey) => asItemArray(nutrition?.[mealKey])).flatMap((item) =>
    item?.unresolved_product && item.product_id ? [item.product_id] : []
  )
}

export function findStoredYazioProduct(nutrition: any, productId: string): any {
  return MEAL_KEYS.flatMap((mealKey) => asItemArray(nutrition?.[mealKey])).find(
    (item) => item?.product_id === productId && item.product_nutrients
  )
}

export function normalizeYazioData(
  summary: YazioDailySummary,
  items: YazioConsumedItemsResponse,
  userId: string,
  date: string
) {
  // Parse date string to create Date object at midnight UTC
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const dateObj = new Date(Date.UTC(year, month - 1, day))

  // Group items by meal time
  const mealGroups: Record<MealGroupKey, any[]> = {
    breakfast: [],
    lunch: [],
    dinner: [],
    snacks: []
  }
  const mealItemMacros: Record<MealGroupKey, MacroTotals> = {
    breakfast: emptyMacroTotals(),
    lunch: emptyMacroTotals(),
    dinner: emptyMacroTotals(),
    snacks: emptyMacroTotals()
  }
  // Items that came without figures of their own
  const sparseIndexes: Record<MealGroupKey, number[]> = {
    breakfast: [],
    lunch: [],
    dinner: [],
    snacks: []
  }

  // Process regular products (manual entries with product_nutrients)
  for (const item of items.products) {
    const mealTime = getMealGroupKey(item.daytime)

    // For regular products, nutrients are in product_nutrients and need to be multiplied by amount
    // product_nutrients contain values per gram/serving, amount is the quantity consumed
    const productNutrients = (item as any).product_nutrients || {}
    const amount = item.amount || 0

    // Calculate actual consumed nutrients by multiplying by amount
    const calories = (productNutrients['energy.energy'] || 0) * amount
    const protein = (productNutrients['nutrient.protein'] || 0) * amount
    const carbs = (productNutrients['nutrient.carb'] || 0) * amount
    const fat = (productNutrients['nutrient.fat'] || 0) * amount
    const fiber =
      (productNutrients['nutrient.fiber'] || productNutrients['nutrient.dietaryfiber'] || 0) *
      amount
    const sugar = (productNutrients['nutrient.sugar'] || 0) * amount

    // Add calculated nutrients to the item
    const enrichedItem = {
      ...item,
      name: (item as any).product_name,
      logged_at: item.date, // Preserve Yazio's original timestamp
      source: 'yazio',
      yazioTimeDerived: true,
      yazioMealDerived: true,
      calories: calories,
      protein: protein,
      carbs: carbs,
      fat: fat,
      fiber: fiber,
      sugar: sugar
    }

    mealGroups[mealTime]!.push(enrichedItem)
    addMacroTotals(mealItemMacros[mealTime], enrichedItem)
    if ((item as any).unresolved_product) {
      sparseIndexes[mealTime].push(mealGroups[mealTime].length - 1)
    }
  }

  // Process simple products (AI-generated items with names already included)
  for (const item of items.simple_products || []) {
    const mealTime = getMealGroupKey(item.daytime)

    // Extract nutrients from the nested structure
    const nutrients = item.nutrients || {}
    const { calories, protein, carbs, fat, fiber, sugar } = extractMacroFields(nutrients)

    // Transform simple_product to match the expected structure with top-level nutrient fields
    const transformedItem = {
      id: item.id,
      date: item.date,
      logged_at: item.date, // Preserve Yazio's original timestamp
      type: item.type,
      daytime: item.daytime,
      name: item.name,
      product_name: item.name, // Already has the name!
      product_brand: null,
      is_ai_generated: item.is_ai_generated,
      source: 'yazio',
      yazioTimeDerived: true,
      yazioMealDerived: true,
      nutrients: item.nutrients, // Keep original for reference
      // Add top-level fields for easy access in analysis
      calories: calories,
      protein: protein,
      carbs: carbs,
      fat: fat,
      fiber: fiber,
      sugar: sugar
    }

    mealGroups[mealTime]!.push(transformedItem)
    addMacroTotals(mealItemMacros[mealTime], transformedItem)
    // A stated zero is a figure too: black coffee
    if (Object.keys(nutrients).length === 0) {
      sparseIndexes[mealTime].push(mealGroups[mealTime].length - 1)
    }
  }

  // Process recipe portions (custom or saved recipes)
  for (const item of items.recipe_portions || []) {
    const mealTime = getMealGroupKey(item.daytime)
    const nutrients = item.nutrients || item.recipe?.nutrients || null
    const { calories, protein, carbs, fat, fiber, sugar } = extractMacroFields(nutrients)

    const name = item.name || item.recipe_name || item.recipe?.name || item.title || 'Recipe'

    const transformedItem = {
      id: item.id,
      date: item.date,
      logged_at: item.date,
      type: item.type || 'recipe_portion',
      daytime: item.daytime,
      name,
      product_name: name,
      product_brand: null,
      serving: item.serving ?? null,
      amount: item.amount ?? item.portion_count ?? item.serving_quantity ?? null,
      // Without a serving label the amount counts portions, not grams
      ...(item.serving ? {} : { unit: 'serving' }),
      serving_quantity: item.serving_quantity ?? null,
      portion_count: item.portion_count ?? null,
      source: 'yazio',
      yazioTimeDerived: true,
      yazioMealDerived: true,
      nutrients,
      calories,
      protein,
      carbs,
      fat,
      fiber,
      sugar
    }

    mealGroups[mealTime]!.push(transformedItem)

    if (hasMeaningfulMacros({ calories, protein, carbs, fat, fiber, sugar })) {
      addMacroTotals(mealItemMacros[mealTime], transformedItem)
    } else {
      sparseIndexes[mealTime].push(mealGroups[mealTime].length - 1)
    }
  }

  // Yazio sometimes returns recipe portions and simple products without per-item nutrients, and a
  // product lookup can fail. The meal summary still includes the correct combined macros. Giving
  // the items their part keeps it when the day is added up from them, and takes it away again when
  // the athlete replaces or deletes one.
  for (const mealTime of Object.keys(mealGroups) as MealGroupKey[]) {
    const missingIndexes = sparseIndexes[mealTime]
    if (missingIndexes.length === 0) continue

    const mealSummaryMacros = getMealSummaryMacros(summary.meals || {}, mealTime)
    const remainingMacros = subtractMacroTotals(mealSummaryMacros, mealItemMacros[mealTime])
    if (!hasMeaningfulMacros(remainingMacros)) continue

    // The amount of a product is in grams, which says nothing against a number of portions
    const weightOf = (item: any) =>
      item.product_id || item.type === 'simple_product' ? 1 : getRecipePortionWeight(item)
    const totalWeight = missingIndexes.reduce(
      (sum, index) => sum + weightOf(mealGroups[mealTime][index]),
      0
    )
    const assignedMacros = emptyMacroTotals()

    missingIndexes.forEach((index, position) => {
      const item = mealGroups[mealTime][index] as any
      const isLast = position === missingIndexes.length - 1
      const ratio = totalWeight > 0 ? weightOf(item) / totalWeight : 1 / missingIndexes.length
      const recoveredMacros = isLast
        ? subtractMacroTotals(remainingMacros, assignedMacros)
        : {
            calories: remainingMacros.calories * ratio,
            protein: remainingMacros.protein * ratio,
            carbs: remainingMacros.carbs * ratio,
            fat: remainingMacros.fat * ratio,
            fiber: remainingMacros.fiber * ratio,
            sugar: remainingMacros.sugar * ratio
          }

      item.calories = recoveredMacros.calories
      item.protein = recoveredMacros.protein
      item.carbs = recoveredMacros.carbs
      item.fat = recoveredMacros.fat
      item.fiber = recoveredMacros.fiber
      item.sugar = recoveredMacros.sugar
      item.nutrients = item.nutrients || {
        'energy.energy': recoveredMacros.calories,
        'nutrient.protein': recoveredMacros.protein,
        'nutrient.carb': recoveredMacros.carbs,
        'nutrient.fat': recoveredMacros.fat,
        ...(recoveredMacros.fiber > 0 ? { 'nutrient.fiber': recoveredMacros.fiber } : {}),
        ...(recoveredMacros.sugar > 0 ? { 'nutrient.sugar': recoveredMacros.sugar } : {})
      }

      addMacroTotals(assignedMacros, recoveredMacros)
      addMacroTotals(mealItemMacros[mealTime], recoveredMacros)
    })
  }

  // Calculate totals from meals data
  const meals = summary.meals || {}
  const totals = emptyMacroTotals()

  // Sum up nutrients from all meals if available
  Object.entries(meals).forEach(([mealName, meal]: [string, any]) => {
    if (meal?.nutrients) {
      const mealNutrients = {
        calories: meal.nutrients['energy.energy'] || 0,
        protein: meal.nutrients['nutrient.protein'] || 0,
        carbs: meal.nutrients['nutrient.carb'] || 0,
        fat: meal.nutrients['nutrient.fat'] || 0,
        fiber: meal.nutrients['nutrient.fiber'] || 0,
        sugar: meal.nutrients['nutrient.sugar'] || 0
      }

      totals.calories += mealNutrients.calories
      totals.protein += mealNutrients.protein
      totals.carbs += mealNutrients.carbs
      totals.fat += mealNutrients.fat
      totals.fiber += mealNutrients.fiber
      totals.sugar += mealNutrients.sugar
    }
  })

  const roundOptionalInt = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value !== 0 ? Math.round(value) : null

  const result = {
    userId,
    date: dateObj,
    calories: roundOptionalInt(totals.calories),
    protein: totals.protein || null,
    carbs: totals.carbs || null,
    fat: totals.fat || null,
    fiber: totals.fiber || null,
    sugar: totals.sugar || null,
    waterMl: roundOptionalInt(summary.water_intake),
    caloriesGoal: roundOptionalInt(summary.goals?.['energy.energy']),
    proteinGoal: summary.goals?.['nutrient.protein'] || null,
    carbsGoal: summary.goals?.['nutrient.carb'] || null,
    fatGoal: summary.goals?.['nutrient.fat'] || null,
    breakfast: mealGroups.breakfast!.length > 0 ? mealGroups.breakfast : null,
    lunch: mealGroups.lunch!.length > 0 ? mealGroups.lunch : null,
    dinner: mealGroups.dinner!.length > 0 ? mealGroups.dinner : null,
    snacks: mealGroups.snacks!.length > 0 ? mealGroups.snacks : null,
    sourcePrecedence: 'yazio',
    rawJson: { summary, items }
  }

  return result
}
