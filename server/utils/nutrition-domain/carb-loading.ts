import { RACE_LOADING_DAYS, raceLoadingCarbs } from '../../../shared/race-plan'
import { calculateMacroTargetCalories } from './energy'
import type { SerializedFuelingPlan, SerializedFuelingWindow } from './types'
import { MEAL_CARB_CAP_PER_KG } from './day-plan'

/** How many days before a big session its surplus carbohydrate can be moved to. */
export const CARB_LOADING_DAYS = 3

export const CARB_LOADING_ADVICE =
  'Carb loading: extra carbohydrate moved here for a big day ahead.'

type LoadablePlan = Pick<SerializedFuelingPlan, 'windows' | 'dailyTotals'> & { notes?: string[] }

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
 * The carbohydrate (g) a day should reach because of a long race soon after it, as in the race plan
 * but not above the athlete's range for hard days. `laterDays` starts with the next day.
 */
export function raceLoadingTarget(
  laterDays: Array<
    Array<{ isRace?: boolean; raceDurationSec?: number; durationSec?: number | null }>
  >,
  weightKg: number,
  maxCarbsPerKg = 10
): number {
  const targets = laterDays
    .slice(0, RACE_LOADING_DAYS)
    .flat()
    .filter((session) => session.isRace)
    .map(
      (race) =>
        raceLoadingCarbs(race.raceDurationSec ?? (race.durationSec || 0), weightKg)?.low ?? 0
    )
  return Math.min(Math.max(0, ...targets), Math.floor(maxCarbsPerKg * weightKg))
}

/** Raises the meals of a day towards the loading target of a race. */
export function loadCarbsForRace<T extends LoadablePlan>(
  plan: T,
  target: number,
  weightKg: number,
  now: Date
): T {
  const missing = target - Number(plan.dailyTotals.carbs || 0)
  if (missing <= 0) return plan

  const loaded = loadCarbs(plan, missing, weightKg, now)
  const { carbs, protein, fat } = loaded.dailyTotals
  const left = Math.round(target - carbs)
  const notes = [...(plan.notes ?? [])]
  if (left >= 10) {
    notes.push(
      `${left}g of carbohydrate exceeds what your meal slots can absorb. Add a snack slot or split a session.`
    )
  }
  return {
    ...loaded,
    notes,
    dailyTotals: {
      ...loaded.dailyTotals,
      // Loading first uses the energy that the macros of the day had left open
      calories: Math.max(
        Number(plan.dailyTotals.calories || 0),
        calculateMacroTargetCalories(carbs, protein || 0, fat || 0)
      )
    }
  }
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
