import { measuredPower } from './power-gaps'
import { sampleCoverageSeconds } from './sample-clock'

export interface Zone {
  name: string
  min: number
  max: number
}

export function isValidHeartRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/**
 * Get zone index for a value given zone definitions
 */
export function getZoneIndex(value: number, zones: Zone[]): number {
  for (let i = 0; i < zones.length; i++) {
    if (value >= zones[i]!.min && value <= zones[i]!.max) {
      return i
    }
  }

  // If value is above all zones, put it in the highest zone
  if (zones.length > 0 && value > zones[zones.length - 1]!.max) {
    return zones.length - 1
  }

  return -1
}

/**
 * Seconds spent in each zone: each reading counts the time it covers, and recording pauses count
 * nothing. Without a matching time stream each reading is one second.
 */
export function calculateZoneSeconds(
  times: unknown,
  values: (number | null | undefined)[],
  zones: Zone[],
  isReading: (value: number) => boolean = () => true
): number[] {
  const seconds = new Array<number>(zones.length).fill(0)
  const covered =
    Array.isArray(times) && times.length === values.length
      ? sampleCoverageSeconds(times as number[])
      : null

  values.forEach((value, index) => {
    if (value === null || value === undefined || !isReading(value)) return
    const zoneIndex = getZoneIndex(value, zones)
    if (zoneIndex < 0) return
    seconds[zoneIndex]! += covered ? covered[index]! : 1
  })

  return seconds
}

/**
 * A workout's times in zones by the athlete's current boundaries. The stored times were counted
 * against older ones, so they only stand in for a channel without readings or without zones.
 */
export function currentZoneTimes(
  stream: {
    time?: unknown
    heartrate?: unknown
    watts?: unknown
    hrZoneTimes?: unknown
    powerZoneTimes?: unknown
    extrasMeta?: unknown
  },
  settings: { hrZones?: unknown; powerZones?: unknown } | null | undefined
) {
  const count = (
    readings: unknown,
    zones: unknown,
    stored: unknown,
    isReading?: (value: number) => boolean
  ) =>
    Array.isArray(readings) && readings.length > 0 && Array.isArray(zones) && zones.length > 0
      ? calculateZoneSeconds(stream.time, readings, zones, isReading)
      : stored

  return {
    hrZoneTimes: count(stream.heartrate, settings?.hrZones, stream.hrZoneTimes, isValidHeartRate),
    powerZoneTimes: count(measuredPower(stream), settings?.powerZones, stream.powerZoneTimes)
  }
}
