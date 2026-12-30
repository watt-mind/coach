import { toSleepHours } from '../../shared/sleep-quality'
import { prisma } from './db'
import type { SleepRecord } from './wellness-edits'

/**
 * The histories that `recordedSleepHours` needs, by wellness ID, for reading many days at once:
 * only a night of 0 hours depends on who wrote it.
 */
export async function getSleepHistories(
  rows: ({ id: string } & SleepRecord)[]
): Promise<Map<string, unknown>> {
  const ids = rows.flatMap((row) =>
    toSleepHours(row.sleepHours, row.sleepSecs, 'manual') === 0 ? [row.id] : []
  )
  if (ids.length === 0) return new Map()
  const found = await prisma.wellness.findMany({
    where: { id: { in: ids } },
    select: { id: true, history: true }
  })
  return new Map(found.map(({ id, history }) => [id, history]))
}
