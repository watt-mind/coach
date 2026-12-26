import type { Workout } from '@prisma/client'
import { namedWorkoutSport } from '../../shared/workout-support-matrix'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { userRepository } from './repositories/userRepository'

/** Whether the general FTP fits: it is the one for cycling. A type that names no sport may be a ride. */
export function usesGeneralFtp(type: string | null | undefined): boolean {
  const sport = namedWorkoutSport(type)
  return sport === null || sport === 'ride'
}

/** Whether the FTP of a profile is one of another sport: not the general one, nor shared with rides. */
export function hasOwnFtp(
  profile: { isDefault?: boolean; types?: string[] } | null | undefined
): boolean {
  return Boolean(
    profile &&
    !profile.isDefault &&
    !profile.types?.some((type) => namedWorkoutSport(type) === 'ride')
  )
}

/**
 * The threshold power to measure a workout against. Power of other sports is not comparable with
 * that of cycling: an easy run can hold a power above the cycling FTP. So these need a threshold
 * of their own, and without one the caller has to go by heart rate.
 */
export async function findWorkoutFtp(
  userId: string,
  workout: Pick<Workout, 'date' | 'type' | 'source' | 'ftp'>
): Promise<number | null> {
  if (usesGeneralFtp(workout.type)) {
    return workout.ftp || (await userRepository.findFtpForDate(userId, workout.date, workout.type))
  }
  // Intervals.icu sends the one of the sport. On other workouts it can be the general one that an
  // earlier calculation used.
  if (workout.source === 'intervals' && workout.ftp) return workout.ftp

  const profile = await sportSettingsRepository.getForActivityType(userId, workout.type!)
  if (!profile?.ftp || !hasOwnFtp(profile)) return null
  if (profile.source === 'intervals') return profile.ftp
  // Profiles made here started with the general FTP of that day, which has often grown since.
  const general = await sportSettingsRepository.getDefault(userId)
  return profile.ftp > (general?.ftp ?? 0) ? profile.ftp : null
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
