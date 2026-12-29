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
 * already holds its own training. `first` are the loads of that day.
 */
export function periodOpeningLoads(before: Loads, first?: Loads): Loads {
  if (first && before.ctl === 0 && first.atl < FIRST_DAY_LOAD_RATIO * first.ctl) {
    // The provider knows training from before our data, so its first loads are no gain of that day.
    return { ctl: first.ctl, atl: first.atl }
  }
  return before
}

export async function getPeriodOpeningLoads(
  userId: string,
  firstDay: Date,
  options: { timezone?: string; exactProviderLoads?: boolean },
  prismaClient?: any
): Promise<Loads> {
  const before = await getInitialPMCValues(userId, firstDay, prismaClient, options)
  const [first] = await calculatePMCForDateRange(
    firstDay,
    firstDay,
    userId,
    before.ctl,
    before.atl,
    prismaClient,
    options
  )
  return periodOpeningLoads(before, first)
}
