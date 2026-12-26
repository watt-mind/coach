import { Prisma } from '@prisma/client'
import type { H3Event } from 'h3'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'
import { calculateZoneSeconds, DEFAULT_HR_ZONES, DEFAULT_POWER_ZONES } from './training-metrics'

interface Recording {
  time?: unknown
  heartrate?: (number | null)[] | null
  watts?: (number | null)[] | null
  hrZoneTimes?: unknown
  powerZoneTimes?: unknown
}
type Settings = { hrZones?: unknown; powerZones?: unknown } | null | undefined

function zoneTotals(stream: Recording, settings: Settings) {
  const hrZones = Array.isArray(settings?.hrZones) ? settings.hrZones : DEFAULT_HR_ZONES
  const powerZones = Array.isArray(settings?.powerZones) ? settings.powerZones : DEFAULT_POWER_ZONES
  const updates: { hrZoneTimes?: number[]; powerZoneTimes?: number[] } = {}
  // Heart rate follows the current profile. Keep existing provider power totals.
  if (hrZones.length && Array.isArray(stream.heartrate) && stream.heartrate.length) {
    const seconds = calculateZoneSeconds(
      stream.time,
      stream.heartrate,
      hrZones,
      (value) => Number.isFinite(value) && value > 0
    )
    if (JSON.stringify(seconds) !== JSON.stringify(stream.hrZoneTimes))
      updates.hrZoneTimes = seconds
  }
  if (
    powerZones.length &&
    Array.isArray(stream.watts) &&
    stream.watts.length &&
    (!Array.isArray(stream.powerZoneTimes) || !stream.powerZoneTimes.length)
  ) {
    updates.powerZoneTimes = calculateZoneSeconds(stream.time, stream.watts, powerZones)
  }
  return { hrZones, powerZones, updates }
}

export function refreshRecordingZones(
  event: H3Event,
  userId: string,
  workout: { id: string; userId: string },
  stream: Recording,
  settings: Settings
) {
  const { hrZones, powerZones, updates } = zoneTotals(stream, settings)
  const session = event.context?.session?.user
  if (
    workout.userId === userId &&
    !session?.isCoaching &&
    !session?.isImpersonating &&
    Object.keys(updates).length
  ) {
    void workoutStreamRepository
      .updateMetadata(workout.id, updates)
      .catch((error) => console.error('Failed to backfill zones:', error))
  }
  return { hrZones, powerZones, updates }
}

export async function importedZoneTimes(userId: string, type: string | null, stream: Recording) {
  const empty = { hrZoneTimes: Prisma.DbNull, powerZoneTimes: Prisma.DbNull }
  if (!stream.heartrate?.length && !stream.watts?.length) return empty
  const settings = await sportSettingsRepository.getForActivityType(userId, type ?? '')
  const { updates } = zoneTotals(
    { time: stream.time, heartrate: stream.heartrate, watts: stream.watts },
    settings
  )
  return { ...empty, ...updates }
}
