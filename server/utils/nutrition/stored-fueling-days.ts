import { prisma } from '../db'

/**
 * The days from `from` on that hold stored targets. For a repeated request that no longer knows
 * from which days its first attempt removed workouts. Never throws.
 */
export async function findStoredFuelingDays(userId: string, from: Date): Promise<Date[]> {
  try {
    const rows = await prisma.nutrition.findMany({
      where: { userId, date: { gte: from } },
      select: { date: true }
    })
    return rows.map((row) => row.date)
  } catch (err) {
    console.error('Failed to read the days with fueling targets:', err)
    return []
  }
}
