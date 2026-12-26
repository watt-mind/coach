import { calendarDaysBetween } from '#shared/event-dates'
export function getMoodLabel(score: number): string {
  if (score >= 8) return 'Great'
  if (score >= 6) return 'Good'
  if (score >= 4) return 'OK'
  return 'Grumpy'
}

export function normalizeStressScore(score: number | null | undefined): number | null {
  if (score === null || score === undefined) return null
  if (score > 10) return Math.max(0, Math.min(10, Math.round(score) / 10))
  return score
}

export function getStressLabel(score: number): string {
  score = normalizeStressScore(score) ?? 0
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getSorenessLabel(score: number): string {
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getFatigueLabel(score: number): string {
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getMotivationLabel(score: number): string {
  if (score >= 8) return 'Extreme'
  if (score >= 6) return 'High'
  if (score >= 4) return 'Average'
  return 'Low'
}

export function getHydrationLabel(val: string | number | null | undefined): string {
  const score = typeof val === 'string' ? parseInt(val) : val
  if (!score) return ''
  const map: Record<number, string> = {
    1: 'Good',
    2: 'OK',
    3: 'Poor',
    4: 'Bad'
  }
  return map[score] || ''
}

export function getInjuryLabel(val: string | number | null | undefined): string {
  const score = typeof val === 'string' ? parseInt(val) : val
  if (!score) return ''
  const map: Record<number, string> = {
    1: 'None',
    2: 'Niggle',
    3: 'Poor',
    4: 'Injured'
  }
  return map[score] || ''
}

/**
 * The wellness record with its sleep in `sleepHours`. Trends and daily metrics call it
 * `hoursSlept`, and some providers store seconds only.
 */
export function withSleepHours<T extends Record<string, any>>(record: T) {
  const fromSeconds =
    record.sleepSecs == null ? null : Math.round((record.sleepSecs / 3600) * 10) / 10
  return { ...record, sleepHours: record.sleepHours ?? record.hoursSlept ?? fromSeconds }
}

/**
 * For each value, those of the last `days` calendar days up to its own. Days without a reading are
 * left out. `dates` are calendar days in ascending order, one for each value.
 */
export function trailingDayWindows<T>(values: T[], dates: (string | Date)[], days: number): T[][] {
  let start = 0
  return values.map((_, index) => {
    while (calendarDaysBetween(dates[start]!, dates[index]!) >= days) start++
    return values.slice(start, index + 1)
  })
}

/** Whether an analysis run says that it belongs to another wellness record than this one. */
export function isRunForOtherWellness(
  run: { tags?: string[] } | undefined,
  wellnessId: string | undefined
) {
  const tag = run?.tags?.find((value) => value.startsWith('wellness:'))
  return Boolean(tag) && tag !== `wellness:${wellnessId}`
}
