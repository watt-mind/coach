import { prisma } from './db'
import {
  calculatePMCForDateRange,
  FIRST_DAY_LOAD_RATIO,
  getInitialPMCValues,
  type Loads
} from './training-stress'

/** Whether the saved display mode of the fitness chart asks for the values of Intervals.icu. */
export function usesExactProviderLoads(dashboardSettings: unknown): boolean {
  return (dashboardSettings as any)?.trainingLoad?.displayMode === 'intervals'
}

export async function readExactProviderLoads(userId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { dashboardSettings: true }
  })
  return usesExactProviderLoads(user?.dashboardSettings)
}

/**
 * What the change over a period is measured from: the loads before its first day, as that day
 * already holds its own training. `days` are the loads of the days of the period.
 */
export function periodOpeningLoads<T extends Loads>(before: Loads, days: T[]): Loads | T {
  // The first import can lie in the middle of the period, after days that hold nothing.
  const first = before.ctl === 0 && days.find(({ ctl, atl }) => ctl > 0 || atl > 0)
  // The provider knows training from before our data, so its first loads are no gain of that day.
  return first && first.atl < FIRST_DAY_LOAD_RATIO * first.ctl ? { ...first } : before
}

export async function getPeriodOpeningLoads(
  userId: string,
  firstDay: Date,
  lastDay: Date,
  options: { timezone?: string; exactProviderLoads?: boolean },
  prismaClient?: any
): Promise<Loads> {
  const before = await getInitialPMCValues(userId, firstDay, prismaClient, options)
  if (before.ctl !== 0) return before
  const days = await calculatePMCForDateRange(
    firstDay,
    lastDay,
    userId,
    before.ctl,
    before.atl,
    prismaClient,
    options
  )
  return periodOpeningLoads(before, days)
}
