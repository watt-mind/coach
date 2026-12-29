import { sportFamily } from './sport-family'

/** Swims are read per 100 m, whatever unit the athlete runs and rides in. */
export const SWIM_PACE_METERS = 100

export const isSwimActivity = (type?: string | null): boolean => sportFamily(type) === 'Swim'

/** "2:04/100m" for seconds per kilometre, or null when there is no pace. */
export function swimPaceText(secondsPerKm: number | null | undefined): string | null {
  if (!secondsPerKm || !Number.isFinite(secondsPerKm) || secondsPerKm < 0) return null
  const total = Math.round((secondsPerKm * SWIM_PACE_METERS) / 1000)
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}/100m`
}
