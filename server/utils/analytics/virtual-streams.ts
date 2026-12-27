import { sportFamily } from '../../../shared/sport-family'
import { calculateWPrimeBalance } from '../performance-metrics'

/**
 * Standard durations (seconds) used for the Mean Maximal Power (MMP) curve.
 */
export const MMP_DURATIONS = [
  5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1200, 1800, 2700, 3600, 5400, 7200
]

export interface RawStreams {
  time?: number[]
  distance?: number[]
  /** Null where the power meter was off. */
  watts?: (number | null)[]
  heartrate?: number[]
  cadence?: number[]
  velocity?: number[]
  altitude?: number[]
  grade?: number[]
  lat?: number[]
  lng?: number[]
}

export type VirtualField = 'torque' | 'vam' | 'decoupling_ratio' | 'power_hr_ratio' | 'w_balance'

// A sensor that was not there is an empty stream, or all zeros
function hasReadings<T extends number | null>(stream: T[] | undefined): stream is T[] {
  return Boolean(stream?.some((value) => Number.isFinite(value) && value !== 0))
}

/** Whether power and cadence are measured at a crank. Running power has no torque. */
export function hasCrankTorque(workoutType?: string | null): boolean {
  const type = workoutType || 'Cycling'
  return sportFamily(type) === 'Ride' || type.toLowerCase() === 'velomobile'
}

/** VAM is measured over the last 30 seconds, or a little more when no sample is that old. */
const VAM_WINDOW_SECONDS = 30

/**
 * Calculates virtual streams derived from raw sensor data, with null where they can't be told.
 */
export function calculateVirtualStream(
  field: VirtualField,
  streams: RawStreams,
  settings?: { ftp?: number; w_prime?: number }
): (number | null)[] {
  const { watts, heartrate, cadence, altitude, time } = streams
  const length = time?.length || watts?.length || 0
  if (length === 0) return []

  const result: (number | null)[] = new Array(length).fill(null)

  switch (field) {
    case 'torque': {
      if (!hasReadings(watts) || !hasReadings(cadence)) return []
      for (let i = 0; i < length; i++) {
        const w = watts[i]
        const c = cadence[i]
        if (w === null) continue
        if (w !== undefined && c !== undefined && c > 10) {
          // Torque (Nm) = (Watts * 60) / (2 * PI * Cadence)
          result[i] = Number(((w * 60) / (2 * Math.PI * c)).toFixed(1))
        } else {
          result[i] = 0
        }
      }
      break
    }

    case 'vam': {
      if (!hasReadings(altitude) || !hasReadings(time)) return []
      // VAM = (Vertical meters / time in seconds) * 3600
      let from = 0
      for (let i = 0; i < length; i++) {
        const latestStart = time[i]! - VAM_WINDOW_SECONDS
        if (!(time[0]! <= latestStart)) continue
        while (time[from + 1]! <= latestStart) from++
        // 0 is a missing sample
        if (!altitude[i] || !altitude[from]) continue
        const diffAlt = altitude[i]! - altitude[from]!
        const diffTime = time[i]! - time[from]!
        if (diffTime > 0 && diffAlt > 0) {
          result[i] = Math.round((diffAlt / diffTime) * 3600)
        } else {
          result[i] = 0
        }
      }
      break
    }

    case 'decoupling_ratio':
    case 'power_hr_ratio': {
      if (!hasReadings(watts) || !hasReadings(heartrate)) return []
      for (let i = 0; i < length; i++) {
        const w = watts[i]
        const hr = heartrate[i]
        if (w != null && hr !== undefined && hr > 40) {
          result[i] = Number((w / hr).toFixed(2))
        }
      }
      break
    }

    case 'w_balance': {
      if (!hasReadings(watts) || !hasReadings(time) || !settings?.ftp || !settings?.w_prime)
        return []
      const power = result.map((_, i) => (watts[i] === null ? null : watts[i] || 0))
      return calculateWPrimeBalance(
        power,
        time.slice(0, length),
        settings.ftp,
        settings.w_prime
      ).wPrimeBalance.map((joules) => (joules === null ? null : Math.round(joules)))
    }
  }

  return result
}
