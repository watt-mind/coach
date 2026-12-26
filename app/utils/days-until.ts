const DAY_MS = 86_400_000

/** Days from today in `timeZone` to a stored calendar day (UTC midnight). */
export function daysUntilDay(day: string | Date, timeZone: string | null | undefined): number {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: timeZone || undefined })
  return Math.floor(new Date(day).getTime() / DAY_MS) - Date.parse(today) / DAY_MS
}
