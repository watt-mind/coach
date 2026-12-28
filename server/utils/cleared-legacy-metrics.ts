import { prisma } from './db'
import { ATHLETE_EDITED_WHERE, athleteEditedFields } from './wellness-edits'

/**
 * The legacy daily metrics without what the athlete cleared on the wellness record of the day, so
 * that reading them in its place does not bring a cleared value back.
 */
export async function withoutClearedMetrics<T extends { date: Date }>(
  userId: string,
  metrics: T[]
): Promise<T[]> {
  if (metrics.length === 0) return metrics
  const edited = await prisma.wellness.findMany({
    where: { userId, date: { in: metrics.map((metric) => metric.date) }, ...ATHLETE_EDITED_WHERE }
  })
  if (edited.length === 0) return metrics
  const byDay = new Map(edited.map((record) => [record.date.getTime(), record]))

  return metrics.map((metric) => {
    const record = byDay.get(metric.date.getTime()) as Record<string, unknown> | undefined
    if (!record) return metric
    const fields = athleteEditedFields(record.history)
    const cleared = Object.keys(metric).filter((key) => {
      const field = key === 'hoursSlept' ? 'sleepHours' : key
      if (!fields.has(field) || record[field] != null) return false
      return field !== 'sleepHours' || record.sleepSecs == null
    })
    return { ...metric, ...Object.fromEntries(cleared.map((key) => [key, null])) }
  })
}
