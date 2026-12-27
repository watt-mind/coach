import type { Workout } from '@prisma/client'
import { prisma } from '../db'

const WINDOW_MS = 5 * 60 * 1000
const BATCH_SIZE = 100
const select = {
  id: true,
  source: true,
  date: true,
  type: true,
  durationSec: true,
  distanceMeters: true
} as const
type Candidate = Pick<Workout, keyof typeof select>

export function overlapWindow(date: Date, durationSec: number, toleranceSec: number) {
  return {
    date: { gte: new Date(+date - WINDOW_MS), lte: new Date(+date + WINDOW_MS) },
    durationSec: { gte: durationSec - toleranceSec, lte: durationSec + toleranceSec }
  }
}

export function findWorkoutOverlaps(
  userId: string,
  source: string | { in: string[] },
  window: ReturnType<typeof overlapWindow>
) {
  return prisma.workout.findMany({ where: { userId, source, ...window }, select })
}

/** Skip known copies before loading Strava summaries, then check again after fetching details. */
export async function* withStravaOverlaps<T extends { start_date: string; moving_time: number }>(
  userId: string,
  summaries: readonly T[],
  isCopy: (row: Candidate, item: T) => boolean
) {
  for (let start = 0; start < summaries.length; start += BATCH_SIZE) {
    const batch = summaries.slice(start, start + BATCH_SIZE)
    const windows = batch.map((item) =>
      overlapWindow(new Date(item.start_date), item.moving_time, 30)
    )
    const rows = await prisma.workout.findMany({
      where: { userId, source: 'intervals', OR: windows },
      select
    })

    for (const [index, item] of batch.entries()) {
      const window = windows[index]!
      const { date, durationSec } = window
      const matchesItem = (row: Candidate) => isCopy(row, item)
      const match = rows.some(
        (row) =>
          row.date >= date.gte &&
          row.date <= date.lte &&
          row.durationSec >= durationSec.gte &&
          row.durationSec <= durationSec.lte &&
          matchesItem(row)
      )
      const recheck = async () =>
        (await findWorkoutOverlaps(userId, 'intervals', window)).some(matchesItem)
      yield { item, match, recheck }
    }
  }
}
