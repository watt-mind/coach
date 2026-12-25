/**
 * The calendar days of a page period and of the one before it. Days are Dates at UTC midnight and
 * keys are YYYY-MM-DD, so `today` must be the athlete's day (`getUserLocalDate`).
 */

export function addDays(day: Date, amount: number) {
  const next = new Date(day)
  next.setUTCDate(next.getUTCDate() + amount)
  return next
}

export function dayKey(day: Date) {
  return day.toISOString().slice(0, 10)
}

export function weekStartMonday(day: Date) {
  return addDays(day, -((day.getUTCDay() + 6) % 7))
}

export function getPeriodWindow(today: Date, period: string | number) {
  let currentStart: Date
  if (period === 'YTD') {
    currentStart = new Date(Date.UTC(today.getUTCFullYear(), 0, 1))
  } else {
    currentStart = addDays(today, 1 - (Number(period) || 30))
  }
  const periodDays = Math.round((today.getTime() - currentStart.getTime()) / 86_400_000) + 1

  return {
    currentStart,
    currentEnd: today,
    previousStart: addDays(currentStart, -periodDays),
    previousEnd: addDays(currentStart, -1)
  }
}
