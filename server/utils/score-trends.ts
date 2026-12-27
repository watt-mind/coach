import { hasLoggedIntake } from '../../shared/nutrition-intake'
import { getEndOfDayUTC, getStartOfDaysAgoUTC, getUserLocalDate } from './date'
import { nutritionRepository } from './repositories/nutritionRepository'
import { workoutRepository } from './repositories/workoutRepository'

/** The score trends that are explained, in days. */
export const TREND_PERIODS = [7, 14, 30, 90]

type TrendType = 'nutrition' | 'workout'

// Nutrition days are calendar dates, not instants
export function firstNutritionDay(timezone: string, period: number) {
  return getUserLocalDate(timezone, getStartOfDaysAgoUTC(timezone, period - 1))
}

export function itemsOfPeriod<T extends { date: Date }>(
  type: TrendType,
  period: number,
  items: T[],
  timezone: string
): T[] {
  const start =
    type === 'nutrition'
      ? firstNutritionDay(timezone, period)
      : getStartOfDaysAgoUTC(timezone, period - 1)
  return items.filter((item) => new Date(item.date).getTime() >= start.getTime())
}

/** Over the items that have the score, as the trend charts average it: a missing one is not 0. */
function averageScore(items: any[], key: string): number | null {
  const scores = items.map((item) => item[key]).filter((score) => typeof score === 'number')
  if (scores.length === 0) return null
  return scores.reduce((sum, score) => sum + score, 0) / scores.length
}

/** Every average is missing: there is nothing to explain. */
const isUnscored = (summary: Record<string, number | null>) =>
  Object.entries(summary).every(([key, value]) => key === 'total' || value === null)

function summarizeNutrition(allNutrition: any[]) {
  // The pages average only days with an overall score, and show no text of another average.
  const scored = allNutrition.filter((n: any) => n.overallScore != null)
  const summary = {
    total: allNutrition.filter((n: any) => n.overallScore != null || hasLoggedIntake(n)).length,
    avgOverall: averageScore(scored, 'overallScore'),
    avgMacroBalance: averageScore(scored, 'macroBalanceScore'),
    avgQuality: averageScore(scored, 'qualityScore'),
    avgAdherence: averageScore(scored, 'adherenceScore'),
    avgHydration: averageScore(scored, 'hydrationScore')
  }
  return isUnscored(summary) ? null : summary
}

function summarizeWorkouts(allWorkouts: any[]) {
  const summary = {
    total: allWorkouts.length,
    avgOverall: averageScore(allWorkouts, 'overallScore'),
    avgTechnical: averageScore(allWorkouts, 'technicalScore'),
    avgEffort: averageScore(allWorkouts, 'effortScore'),
    avgPacing: averageScore(allWorkouts, 'pacingScore'),
    avgExecution: averageScore(allWorkouts, 'executionScore')
  }
  return isUnscored(summary) ? null : summary
}

/** Null when the period has no score. */
export function summarizeScores(
  type: TrendType,
  items: any[]
): Record<string, number | null> | null {
  return type === 'nutrition' ? summarizeNutrition(items) : summarizeWorkouts(items)
}

export const metricAverage = (summary: Record<string, number | null>, metric: string) =>
  summary[`avg${metric.charAt(0).toUpperCase()}${metric.slice(1)}`]

/** Whether an explanation of the stored score still explains the current one. */
export function isSameScore(stored: number | null | undefined, current: number | null | undefined) {
  if (current == null) return stored == null
  return stored != null && Math.abs(stored - current) < 0.05
}

/**
 * The explanations whose score the data still gives. One that was written before a workout or a
 * nutrition day was changed or deleted is left out.
 */
export async function keepCurrentTrends<
  T extends { type: string; period: number; metric: string; score: number | null }
>(userId: string, timezone: string, trends: T[]): Promise<T[]> {
  if (trends.length === 0) return trends
  const longest = Math.max(...TREND_PERIODS)

  const [nutrition, workouts] = await Promise.all([
    nutritionRepository.getForUser(userId, {
      startDate: firstNutritionDay(timezone, longest),
      endDate: getUserLocalDate(timezone),
      select: {
        date: true,
        calories: true,
        protein: true,
        carbs: true,
        fat: true,
        waterMl: true,
        overallScore: true,
        macroBalanceScore: true,
        qualityScore: true,
        adherenceScore: true,
        hydrationScore: true
      }
    }),
    workoutRepository.getForUser(userId, {
      startDate: getStartOfDaysAgoUTC(timezone, longest - 1),
      endDate: getEndOfDayUTC(timezone),
      select: {
        date: true,
        overallScore: true,
        technicalScore: true,
        effortScore: true,
        pacingScore: true,
        executionScore: true
      }
    })
  ])

  return trends.filter((trend) => {
    const type = trend.type as TrendType
    const items: any[] = type === 'nutrition' ? nutrition : workouts
    const summary = summarizeScores(type, itemsOfPeriod(type, trend.period, items, timezone))
    return !!summary && isSameScore(trend.score, metricAverage(summary, trend.metric))
  })
}
