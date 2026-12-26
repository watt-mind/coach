import { findBestWindows } from './interval-detection'
import { replaceImplausiblePower } from './stream-plausibility'

export interface PowerCurveWindow {
  duration: number
  durationLabel: string
  power: number
  startIndex: number
  endIndex: number
  startTime: number
  endTime: number
}

export const STANDARD_POWER_CURVE_DURATIONS = [5, 10, 30, 60, 120, 300, 600, 1200, 1800, 3600]

function toFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

export function formatPowerCurveDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`
  return `${Math.floor(seconds / 3600)}h`
}

export function computePowerCurveWindows(
  wattsInput: unknown,
  timeInput: unknown,
  durations = STANDARD_POWER_CURVE_DURATIONS
): PowerCurveWindow[] {
  if (!Array.isArray(wattsInput) || wattsInput.length === 0) return []

  const watts = replaceImplausiblePower(
    wattsInput.map((value) => {
      const parsed = toFiniteNumber(value)
      return parsed !== null && parsed > 0 ? parsed : 0
    })
  )

  if (watts.length < 2) return []

  const time = Array.isArray(timeInput)
    ? timeInput.map((value) => toFiniteNumber(value) ?? NaN)
    : null
  const best = findBestWindows(time, watts, durations, { pauses: 'zero' })

  return durations.flatMap((duration, position) => {
    const window = best[position]
    if (!window || window.average <= 0) return []
    return {
      duration,
      durationLabel: formatPowerCurveDuration(duration),
      power: Math.round(window.average),
      startIndex: window.startIndex,
      endIndex: window.endIndex,
      startTime: window.startTime,
      endTime: window.endTime
    }
  })
}
