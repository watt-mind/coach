import { prisma } from '../db'
import type { Prisma } from '@prisma/client'
import { bodyMetricResolver } from '../services/bodyMetricResolver'
import { namedWorkoutSport, usesGeneralFtp } from '../../../shared/workout-support-matrix'
import { findSportProfile, thresholdProfile } from '../../../shared/sport-family'
import { sportSettingsRepository } from './sportSettingsRepository'

/** Devices can sync a few days late. */
const RECENT_WORKOUT_MS = 7 * 24 * 60 * 60 * 1000

/**
 * What an athlete's FTP of any day follows from, oldest first. For charts that ask it for each of
 * hundreds of workouts, which would search the whole history several times for each.
 */
export async function loadFtpHistory(userId: string) {
  const [settings, user, workouts, changes] = await Promise.all([
    sportSettingsRepository.getByUserId(userId),
    prisma.user.findUnique({ where: { id: userId }, select: { ftp: true } }),
    prisma.workout.findMany({
      where: { userId, isDuplicate: false, ftp: { gt: 0 } },
      orderBy: { date: 'asc' },
      select: { ftp: true, date: true, type: true, source: true, intensity: true }
    }),
    prisma.metricHistory.findMany({
      where: { userId, type: 'FTP', source: 'MANUAL' },
      orderBy: { date: 'asc' },
      select: { value: true, oldValue: true, date: true }
    })
  ])
  return { settings, user, workouts, changes }
}

export type FtpHistory = Awaited<ReturnType<typeof loadFtpHistory>>
type DateRange = { gt: Date } | { lte: Date }

/** The row next to a date in rows that are sorted by theirs: the last one up to it or the first after. */
function findNearest<T extends { date: Date }>(
  rows: T[],
  range: DateRange,
  matches: (row: T) => boolean = () => true
): T | null {
  const found =
    'gt' in range
      ? rows.find((row) => row.date > range.gt && matches(row))
      : rows.findLast((row) => row.date <= range.lte && matches(row))
  return found ?? null
}

/** The stored activity types that share a threshold power with this one. */
async function findTypesOfSport(
  userId: string,
  activityType: string | null | undefined,
  sharesFtp: (type: string | null) => boolean,
  history?: FtpHistory
) {
  // An activity that names no sport may be a ride, and a triathlon is measured by the cycling FTP.
  const sportOf = (type?: string | null) =>
    usesGeneralFtp(type) ? 'ride' : (namedWorkoutSport(type) ?? 'ride')
  const sport = sportOf(activityType)
  const stored = history
    ? Array.from(new Set(history.workouts.map(({ type }) => type)), (type) => ({ type }))
    : await prisma.workout.groupBy({
        by: ['type'],
        where: { userId, isDuplicate: false, ftp: { gt: 0 } }
      })
  return [
    activityType ?? null,
    ...stored.flatMap(({ type }) => (sportOf(type) === sport && sharesFtp(type) ? [type] : []))
  ]
}

export const userRepository = {
  async getUiLanguage(userId: string) {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { uiLanguage: true }
    })
    return user?.uiLanguage
  },

  /**
   * Get full user details by ID
   */
  async getById(userId: string) {
    return prisma.user.findUnique({
      where: { id: userId }
    })
  },

  /**
   * Get user by email
   */
  async getByEmail(email: string) {
    return prisma.user.findUnique({
      where: { email }
    })
  },

  /**
   * Update user profile data
   */
  async update(userId: string, data: Prisma.UserUpdateInput) {
    return prisma.user.update({
      where: { id: userId },
      data
    })
  },

  /**
   * The FTP that an athlete had in a sport on the day of a workout which does not name its own.
   * An FTP never counts for another sport. In this order:
   * 1. For a workout of the last days, the one in the sport profile now, or else the general one,
   *    unless the athlete changed that since.
   * 2. The last one known up to that day: from a workout of the sport or a change of the general FTP.
   * 3. The first one known after that day, which is closer to it than today's.
   * 4. The one in the profile now, as in 1.
   * Null if nothing is set; an assumed FTP would produce a made-up load.
   */
  async findFtpForDate(
    userId: string,
    date: Date,
    activityType?: string | null,
    /** Answers from this instead of the database. */
    history?: FtpHistory
  ): Promise<number | null> {
    const [settings, user] = history
      ? [history.settings, history.user]
      : await Promise.all([
          sportSettingsRepository.getByUserId(userId),
          prisma.user.findUnique({ where: { id: userId }, select: { ftp: true } })
        ])
    const generalFtp = user?.ftp || null
    /** The profile with an FTP of its own. Null for a sport that has the general one. */
    const findOwnProfile = (type?: string | null) => {
      const profile = thresholdProfile(findSportProfile<any>(settings, type), 'ftp')
      return !profile?.ftp || profile.isDefault || profile.ftp === generalFtp ? null : profile
    }
    const profile = findSportProfile<any>(settings, activityType)
    const ownProfile = findOwnProfile(activityType)
    const currentFtp: number | null = profile?.ftp || generalFtp
    const findWorkout = async (range: DateRange, order: Prisma.SortOrder) => {
      if (history) {
        return findNearest(
          history.workouts,
          range,
          ({ type, source, intensity }) =>
            types.includes(type) && (!ownProfile || source === 'intervals' || intensity !== null)
        )
      }
      return prisma.workout.findFirst({
        where: {
          userId,
          isDuplicate: false,
          OR: types.map((type) => ({ type })),
          date: range,
          ftp: { gt: 0 },
          // Our calculation used to store the FTP of any sport, and left the intensity empty.
          ...(ownProfile && {
            AND: { OR: [{ source: 'intervals' }, { intensity: { not: null } }] }
          })
        },
        orderBy: { date: order },
        select: { ftp: true, date: true }
      })
    }
    // Only changes of the general FTP are logged. A sport with an FTP of its own does not follow it.
    const findChange = async (range: DateRange, order: Prisma.SortOrder) => {
      if (ownProfile) return null
      return history
        ? findNearest(history.changes, range)
        : prisma.metricHistory.findFirst({
            // Detected values are proposals, which the athlete may not have accepted.
            where: { userId, type: 'FTP', source: 'MANUAL', date: range },
            orderBy: { date: order },
            select: { value: true, oldValue: true, date: true }
          })
    }

    if (currentFtp && Date.now() - date.getTime() < RECENT_WORKOUT_MS) {
      // A change made since then, such as after a test, counts from its own day on.
      const change = await findChange({ gt: date }, 'asc')
      if (!change) return currentFtp
      if (change.oldValue) return Math.round(change.oldValue)
      // A new setting can follow a period without FTP. Check the history below.
    }

    const types = await findTypesOfSport(
      userId,
      activityType,
      (type) => findOwnProfile(type)?.id === ownProfile?.id,
      history
    )
    const [lastWorkout, lastChange] = await Promise.all([
      findWorkout({ lte: date }, 'desc'),
      findChange({ lte: date }, 'desc')
    ])
    // A manual clear is logged as zero. Only a later recording can supply an FTP again.
    if (lastChange?.value === 0 && (!lastWorkout || lastWorkout.date <= lastChange.date)) {
      return null
    }
    if (lastChange && lastChange.value > 0) {
      // A workout after the change can still have been calculated with the FTP from before it.
      const isOutdated =
        !lastWorkout ||
        lastWorkout.date < lastChange.date ||
        lastWorkout.ftp === lastChange.oldValue
      if (isOutdated) return Math.round(lastChange.value)
    }
    if (lastWorkout) return lastWorkout.ftp

    const [nextWorkout, nextChange] = await Promise.all([
      findWorkout({ gt: date }, 'asc'),
      findChange({ gt: date }, 'asc')
    ])
    if (nextChange && !(nextWorkout && nextWorkout.date < nextChange.date)) {
      // Without an old value it is the first FTP of all, which also counts for the time before it.
      const known = nextChange.oldValue || nextChange.value
      if (known) return Math.round(known)
    }
    return nextWorkout?.ftp ?? currentFtp
  },

  /**
   * Get the effective LTHR (Lactate Threshold Heart Rate) for a specific date.
   * Currently maps to maxHr * 0.9 as a rough estimate if not explicitly stored,
   * but ideally we would track LTHR separately.
   */
  async getLthrForDate(userId: string, date: Date): Promise<number | null> {
    // For now, we rely on current Max HR from profile as the anchor,
    // since we don't have LTHR snapshots on workouts yet (schema limitation).
    // TODO: Add lthr to Workout model for snapshots
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { maxHr: true }
    })

    if (user?.maxHr) {
      // Estimate LTHR as ~90% of Max HR for now if not available
      return Math.round(user.maxHr * 0.9)
    }

    return null
  },

  /**
   * Get effective Max HR for a date
   */
  async getMaxHrForDate(userId: string, date: Date): Promise<number | null> {
    // Similar to FTP, we could look for workouts with maxHr data,
    // but Max HR doesn't fluctuate like FTP. Current profile is usually safe.
    // However, for strict historical accuracy, we could look at workouts.
    const workout = await prisma.workout.findFirst({
      where: {
        userId,
        date: { lte: date },
        maxHr: { not: null }
      },
      orderBy: { date: 'desc' },
      select: { maxHr: true }
    })

    if (workout?.maxHr) {
      // Note: Workout maxHr is the max reached in that workout, NOT the user's physiological max.
      // So actually, using workout.maxHr is incorrect for "What was my Max HR setting?".
      // We should stick to the User profile for now unless we add a UserHistory table.
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { maxHr: true }
    })

    return user?.maxHr || null
  },

  /**
   * Get the effective Weight for a user at a specific date.
   * Strategy:
   * 1. Look for a Wellness entry on that exact date.
   * 2. Look for the most recent Wellness entry before that date (within 30 days).
   * 3. Fallback to current User profile weight.
   */
  async getWeightForDate(userId: string, date: Date): Promise<number | null> {
    // 1. Exact date or recent history
    const wellness = await prisma.wellness.findFirst({
      where: {
        userId,
        date: { lte: date },
        weight: { not: null }
      },
      orderBy: { date: 'desc' },
      select: { weight: true }
    })

    if (wellness?.weight) {
      return wellness.weight
    }

    const effectiveWeight = await bodyMetricResolver.resolveEffectiveWeight(userId)
    return effectiveWeight.value || null
  },

  /**
   * Get the effective Home Altitude for a user at a specific date.
   * Strategy:
   * 1. Future: Look for a "UserLocationHistory" if we implement it.
   * 2. Current: Fallback to User.altitude (home base).
   * 3. Default: 0 (Sea level).
   */
  async getAltitudeForDate(userId: string, date: Date): Promise<number> {
    // TODO: We could infer this from recent workouts around this date?
    // For now, simpler is better. Use the profile setting.
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { altitude: true } as any // Cast to any until client is regenerated
    })

    return (user as any)?.altitude || 0
  }
}
