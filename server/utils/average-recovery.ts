/** The average of the days that have a recovery score, for a prompt. */
export function formatAverageRecovery(days: Array<{ recoveryScore?: number | null }>): string {
  const scores = days.flatMap((day) => day.recoveryScore ?? [])
  if (scores.length === 0) return 'N/A (no data)'
  const average = scores.reduce((sum, score) => sum + score, 0) / scores.length
  const count = `${scores.length} ${scores.length === 1 ? 'day' : 'days'} with a score`
  return `${average.toFixed(0)}% (${count})`
}
