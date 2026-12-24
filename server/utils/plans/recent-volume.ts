import { prisma } from '../db'
import { computeRampBaseMinutes } from './week-targets'

/** The volume a plan may start from, based on the training of the last 28 days. (CW-320) */
export async function getRampBaseMinutes(userId: string): Promise<number> {
  const recentLoad = await prisma.workout.aggregate({
    _sum: { durationSec: true },
    where: {
      userId,
      isDuplicate: false,
      date: { gte: new Date(Date.now() - 28 * 24 * 60 * 60 * 1000) }
    }
  })
  return computeRampBaseMinutes((recentLoad._sum.durationSec || 0) / 60 / 4)
}
