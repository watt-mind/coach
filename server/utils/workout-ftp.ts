import type { Workout } from '@prisma/client'
import { isWholeSession, thresholdProfile } from '../../shared/sport-family'
import { hasOwnFtp, usesGeneralFtp } from '../../shared/workout-support-matrix'
import { prisma } from './db'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { userRepository, type FtpHistory } from './repositories/userRepository'

export { hasOwnFtp, usesGeneralFtp }

/** A multisport session can use cycling FTP for its load without establishing a new threshold. */
export function canDetectFtp(type: string | null | undefined, ownProfile: boolean) {
  return !isWholeSession(type) && (ownProfile || usesGeneralFtp(type))
}

/**
 * The threshold power to measure a workout against. Power of other sports is not comparable with
 * that of cycling: an easy run can hold a power above the cycling FTP. So these need a threshold
 * of their own, and without one the caller has to go by heart rate.
 */
export async function findWorkoutFtp(
  userId: string,
  workout: Pick<Workout, 'date' | 'type' | 'source' | 'ftp'>,
  /** For many workouts of one athlete, see `loadFtpHistory`. Read only when a ride needs it. */
  loadHistory?: () => Promise<FtpHistory>
): Promise<number | null> {
  if (usesGeneralFtp(workout.type)) {
    return (
      workout.ftp ||
      (await userRepository.findFtpForDate(
        userId,
        workout.date,
        workout.type,
        ...(loadHistory ? [await loadHistory()] : [])
      ))
    )
  }
  // Intervals.icu sends the one of the sport. On other workouts it can be the general one that an
  // earlier calculation used.
  if (workout.source === 'intervals' && workout.ftp) return workout.ftp

  const profile = thresholdProfile(
    await sportSettingsRepository.getForActivityType(userId, workout.type!),
    'ftp'
  )
  return findEnteredFtp(userId, profile, () => sportSettingsRepository.getDefault(userId))
}

/** The FTP of the profile of another sport than cycling, unless it was only taken over from there. */
export async function findEnteredFtp(
  userId: string,
  profile: any,
  loadGeneral: () => Promise<{ ftp?: number | null } | null | undefined>
): Promise<number | null> {
  if (!profile?.ftp || !hasOwnFtp(profile)) return null
  if (profile.source === 'intervals') return profile.ftp
  // Profiles made here started with the general FTP of that day, which has often grown since.
  const general = await loadGeneral()
  if (profile.ftp > (general?.ftp ?? 0)) return profile.ftp
  if (profile.ftp === general?.ftp) return null
  return (await isEnteredFtp(userId, profile)) ? profile.ftp : null
}

/**
 * Whether the athlete must have entered the FTP of a profile: a general one is on record from before
 * the profile was made, or there was none at that time, and no general one was ever this value.
 */
async function isEnteredFtp(
  userId: string,
  profile: { ftp: number; createdAt?: Date }
): Promise<boolean> {
  const { ftp, createdAt } = profile
  if (!createdAt) return false
  const [user, changes] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { ftp: true } }),
    prisma.metricHistory.findMany({
      where: { userId, type: 'FTP', source: 'MANUAL' },
      select: { value: true, oldValue: true, date: true }
    })
  ])
  const [first] = changes.sort((a, b) => a.date.getTime() - b.date.getTime())
  if (!first) return false
  // The first general FTP came after the profile, which so had none to start with.
  const hadNoGeneral = !first.oldValue && first.value > 0
  if (first.date > createdAt && !hadNoGeneral) return false

  const general = [user?.ftp, ...changes.flatMap(({ value, oldValue }) => [value, oldValue])]
  if (general.some((value) => value && Math.round(value) === ftp)) return false
  // Changes were not always logged, but workouts keep the FTP of their day. An earlier calculation
  // stored the general one with any sport. Read last: this goes through all workouts.
  const workouts = await prisma.workout.findMany({
    where: { userId, ftp },
    distinct: ['type', 'source'],
    select: { type: true, source: true }
  })
  return !workouts.some(({ type, source }) => usesGeneralFtp(type) || source !== 'intervals')
}

/**
 * The threshold power to show with a workout, and to calculate what is left above it. `general` is
 * the value that is used for a ride. Null for a workout of another sport without its own threshold.
 */
export async function findShownFtp(
  userId: string,
  workout: { date: Date; type?: string | null; source?: string | null; ftp?: number | null },
  general: number | null | undefined
): Promise<number | null> {
  if (usesGeneralFtp(workout.type)) return general || null
  return findWorkoutFtp(userId, {
    date: workout.date,
    type: workout.type ?? null,
    source: workout.source ?? '',
    ftp: workout.ftp ?? null
  })
}
