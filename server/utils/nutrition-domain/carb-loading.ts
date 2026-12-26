import type { SerializedFuelingPlan, SerializedFuelingWindow } from './types'
import { MEAL_CARB_CAP_PER_KG } from './day-plan'

/** How many days before a big session its surplus carbohydrate can be moved to. */
export const CARB_LOADING_DAYS = 3

export const CARB_LOADING_ADVICE =
  'Carb loading: extra carbohydrate moved here for a big day ahead.'

type LoadablePlan = Pick<SerializedFuelingPlan, 'windows' | 'dailyTotals'>

function carbRoom(window: SerializedFuelingWindow, mealCarbCap: number): number {
  if (window.type === 'INTRA_WORKOUT' || window.type === 'WORKOUT_EVENT') return 0
  const cap = Math.min(mealCarbCap, window.maxCarbs ?? mealCarbCap)
  return Math.max(0, Math.floor(cap - Number(window.targetCarbs || 0)))
}

/**
 * Carbohydrate (g) that the days after a day cannot hold. `laterPlans` starts with the next day.
 * What fits into a day in between stays there; the rest moves on towards the first day.
 */
export function carbsToLoadAhead(laterPlans: Array<LoadablePlan | null>, weightKg: number): number {
  const mealCarbCap = weightKg * MEAL_CARB_CAP_PER_KG
  return laterPlans.reduceRight((debt, plan) => {
    if (!plan) return debt
    const room = (plan.windows || []).reduce((sum, w) => sum + carbRoom(w, mealCarbCap), 0)
    return Math.max(0, debt - room) + Number(plan.dailyTotals?.unplacedCarbs || 0)
  }, 0)
}

/**
 * Adds carbohydrate for the days ahead to the meals of a day. Meals still to come are filled first,
 * but the day's total does not depend on the time of day it is worked out.
 */
export function loadCarbs<T extends LoadablePlan>(
  plan: T,
  carbs: number,
  weightKg: number,
  now: Date
): T {
  const mealCarbCap = weightKg * MEAL_CARB_CAP_PER_KG
  const windows = (plan.windows || []).map((window) => ({ ...window }))
  const isOver = (window: SerializedFuelingWindow) => new Date(window.endTime) <= now

  let left = carbs
  for (const window of [...windows.filter((w) => !isOver(w)), ...windows.filter(isOver)]) {
    const added = Math.min(left, carbRoom(window, mealCarbCap))
    if (added <= 0) continue
    window.targetCarbs = Number(window.targetCarbs || 0) + added
    if (window.targetKcal !== undefined) window.targetKcal += added * 4
    window.advice = CARB_LOADING_ADVICE
    left -= added
  }

  const loaded = carbs - left
  if (loaded <= 0) return plan
  return {
    ...plan,
    windows,
    dailyTotals: {
      ...plan.dailyTotals,
      carbs: Number(plan.dailyTotals.carbs || 0) + loaded,
      calories: Number(plan.dailyTotals.calories || 0) + loaded * 4
    }
  }
}
