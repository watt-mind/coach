import { measuredPower } from './power-gaps'
import { hasUsableClock, sampleCoverageSeconds } from './sample-clock'
import { hasPowerZonesOfItsSport } from './workout-support-matrix'

export interface Zone {
  name: string
  min: number
  max: number
}

export function isValidHeartRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/** A channel of zeros and gaps alone measured nothing. */
export function hasReadings(values: unknown): values is (number | null)[] {
  return Array.isArray(values) && values.some((value) => typeof value === 'number' && value > 0)
}

/** Stored times of a power channel of zeros were counted from those zeros, all in zone 1. */
export function storedPowerZoneTimes(watts: unknown, stored: unknown) {
  const countedFromZeros =
    Array.isArray(watts) &&
    watts.length > 0 &&
    !hasReadings(watts) &&
    Array.isArray(stored) &&
    stored[0] > 0 &&
    stored.slice(1).every((seconds) => !seconds)
  return countedFromZeros ? null : stored
}

/**
 * Get zone index for a value given zone definitions
 */
export function getZoneIndex(value: number, zones: Zone[]): number {
  const first = zones[0]
  if (!first || value < first.min) return -1
  // By the upper bound alone, as `identifyZone` does: 110.5 W lies between 110 and 111.
  const index = zones.findIndex((zone) => value <= zone.max)
  // Above all zones counts in the highest one
  return index === -1 ? zones.length - 1 : index
}

/**
 * Seconds spent in each zone: each reading counts the time it covers, and recording pauses count
 * nothing. Without a usable time stream each reading is one second.
 */
export function calculateZoneSeconds(
  times: unknown,
  values: (number | null | undefined)[],
  zones: Zone[],
  isReading: (value: number) => boolean = () => true,
  coverage?: number[]
): number[] {
  const seconds = new Array<number>(zones.length).fill(0)
  const covered =
    Array.isArray(times) && times.length >= values.length * 0.95 && hasUsableClock(times)
      ? (coverage ?? sampleCoverageSeconds(times as number[]))
      : null

  values.forEach((value, index) => {
    if (value === null || value === undefined || !isReading(value)) return
    const zoneIndex = getZoneIndex(value, zones)
    if (zoneIndex < 0) return
    seconds[zoneIndex]! += covered ? (covered[index] ?? 0) : 1
  })

  return seconds
}

/**
 * A workout's times in zones by the athlete's current boundaries. The stored times were counted
 * against older ones, so they only stand in for a channel without readings or without zones. An
 * empty list of power times says that the athlete has no power zones for this sport.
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
  settings:
    | { hrZones?: unknown; powerZones?: unknown; isDefault?: boolean; types?: string[] }
    | null
    | undefined,
  type: string | null | undefined
) {
  const count = (
    readings: unknown,
    zones: unknown,
    stored: unknown,
    isReading?: (value: number) => boolean
  ) =>
    hasReadings(readings) && Array.isArray(zones) && zones.length > 0
      ? calculateZoneSeconds(stream.time, readings, zones, isReading)
      : stored

  const watts = measuredPower(stream)

  return {
    hrZoneTimes: count(stream.heartrate, settings?.hrZones, stream.hrZoneTimes, isValidHeartRate),
    powerZoneTimes: hasPowerZonesOfItsSport(type, settings)
      ? count(watts, settings?.powerZones, storedPowerZoneTimes(watts, stream.powerZoneTimes))
      : []
  }
}
