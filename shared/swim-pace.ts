import { sportFamily } from './sport-family'

/** Swims are read per 100 m, whatever unit the athlete runs and rides in. */
export const SWIM_PACE_METERS = 100

export const isSwimActivity = (type?: string | null): boolean => sportFamily(type) === 'Swim'

export function splitPaceMeters(type?: string | null) {
  const family = sportFamily(type)
  if (family === 'Swim') return SWIM_PACE_METERS
  if (family === 'Rowing') return 500
  return null
}

/** "2:04/100m" for seconds per kilometre, or null when there is no pace. */
export function swimPaceText(secondsPerKm: number | null | undefined): string | null {
  return splitPaceText(secondsPerKm, SWIM_PACE_METERS)
}

export function splitPaceText(
  secondsPerKm: number | null | undefined,
  meters: number
): string | null {
  if (!secondsPerKm || !Number.isFinite(secondsPerKm) || secondsPerKm < 0) return null
  const total = Math.round((secondsPerKm * meters) / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}/${meters}m`
}
