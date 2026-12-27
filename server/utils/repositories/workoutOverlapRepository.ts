import { prisma } from '../db'

const WINDOW_MS = 5 * 60 * 1000
const BATCH_SIZE = 100

/** Check summaries in provider order, matching only copies from the other sources. */
export async function* withWorkoutOverlaps<T>(
  userId: string,
  summaries: readonly T[],
  source: string | { in: string[] },
  toleranceSec: number,
  timing: (item: T) => { date: Date; durationSec: number }
) {
  for (let start = 0; start < summaries.length; start += BATCH_SIZE) {
    const batch = summaries.slice(start, start + BATCH_SIZE)
    const windows = batch.map((item) => {
      const { date, durationSec } = timing(item)
      return {
        date: { gte: new Date(+date - WINDOW_MS), lte: new Date(+date + WINDOW_MS) },
        durationSec: { gte: durationSec - toleranceSec, lte: durationSec + toleranceSec }
      }
    })
    const rows = await prisma.workout.findMany({
      where: { userId, source, OR: windows },
      select: { id: true, source: true, date: true, type: true, durationSec: true }
    })

    for (const [index, item] of batch.entries()) {
      const { date, durationSec } = windows[index]!
      const matches =
        batch.length === 1
          ? rows
          : rows.filter(
              (row) =>
                row.date >= date.gte &&
                row.date <= date.lte &&
                row.durationSec >= durationSec.gte &&
                row.durationSec <= durationSec.lte
            )
      yield { item, matches }
    }
  }
}
