import type { Workout } from '@prisma/client'
import { userRepository } from './repositories/userRepository'
import {
  calculateNormalizedPower,
  coversWorkoutWithPower,
  isImplausibleLoad,
  missingPowerValues,
  powerPerSecond
} from './power-metrics'
import { findWorkoutFtp, usesGeneralFtp } from './workout-ftp'

type PowerStreams = NonNullable<Parameters<typeof coversWorkoutWithPower>[0]>

/** From here on the threshold power drops by about 1% per 100 m (Bassett et al. 1999). */
const HIGH_ALTITUDE_M = 1500

/**
 * The TSS of a workout from its recorded power, with the values to store in its empty fields. Null
 * without a threshold power, or when the recording does not tell the load of the whole workout.
 */
export async function calculatePowerLoad(
  userId: string,
  workout: Pick<
    Workout,
    'date' | 'type' | 'source' | 'ftp' | 'durationSec' | 'normalizedPower' | 'intensity'
  >,
  streams: PowerStreams | null
) {
  const recorded = streams?.watts
  if (!Array.isArray(recorded) || recorded.length === 0) return null
  if (!coversWorkoutWithPower(streams!, workout.durationSec)) return null

  // The FTP of the workout's own date and sport, so that the time of the import does not matter
  const ftp = await findWorkoutFtp(userId, workout)
  if (!ftp) return null

  // TODO: Get altitude for workout location if available, otherwise use home altitude
  const altitude = await userRepository.getAltitudeForDate(userId, workout.date)
  const effectiveFtp =
    altitude > HIGH_ALTITUDE_M ? Math.round(ftp * (1 - (altitude - HIGH_ALTITUDE_M) / 10_000)) : ftp

  const watts = powerPerSecond(recorded, streams!.time as number[] | null)
  const normalizedPower = workout.normalizedPower || calculateNormalizedPower(watts)
  const intensity = normalizedPower / effectiveFtp
  const durationSec = workout.durationSec || watts.length
  const tss = Math.round((durationSec / 3600) * intensity ** 2 * 1000) / 10
  // Only zeros mean that the sensor sent nothing.
  if (!(tss > 0) || isImplausibleLoad(tss, durationSec)) return null

  return {
    tss,
    effectiveFtp,
    values: missingPowerValues(workout, {
      normalizedPower,
      intensity,
      // Later rides take it over, so only one for cycling is stored.
      ftp: usesGeneralFtp(workout.type) ? ftp : null
    })
  }
}
