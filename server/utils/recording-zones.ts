import { Prisma } from '@prisma/client'
import type { H3Event } from 'h3'
import { sportSettingsRepository } from './repositories/sportSettingsRepository'
import { workoutStreamRepository } from './repositories/workoutStreamRepository'
import { hasPowerZonesOfItsSport } from '../../shared/workout-support-matrix'
import { currentZoneTimes, DEFAULT_HR_ZONES, DEFAULT_POWER_ZONES } from './training-metrics'

interface Recording {
  time?: unknown
  heartrate?: (number | null)[] | null
  watts?: (number | null)[] | null
  hrZoneTimes?: unknown
  powerZoneTimes?: unknown
  /** Tells where the power meter was off. */
  extrasMeta?: unknown
}
type Settings =
  | { hrZones?: unknown; powerZones?: unknown; isDefault?: boolean; types?: string[] }
  | null
  | undefined

function zoneTotals(stream: Recording, settings: Settings, type: string | null | undefined) {
  const hrZones = Array.isArray(settings?.hrZones) ? settings.hrZones : DEFAULT_HR_ZONES
  const ownZones = Array.isArray(settings?.powerZones) ? settings.powerZones : DEFAULT_POWER_ZONES
  const powerZones = hasPowerZonesOfItsSport(type, settings) ? ownZones : []
  const current = currentZoneTimes(stream, { ...settings, hrZones, powerZones }, type)
  const updates: { hrZoneTimes?: number[]; powerZoneTimes?: number[] } = {}
  for (const key of ['hrZoneTimes', 'powerZoneTimes'] as const) {
    // Nothing to clear when there is no power either
    if (!stream[key] && !(current[key] as unknown[] | null)?.length) continue
    if (JSON.stringify(current[key] ?? null) !== JSON.stringify(stream[key] ?? null))
      updates[key] = current[key] as number[]
  }
  return { hrZones, powerZones, updates }
}

export function refreshRecordingZones(
  event: H3Event,
  userId: string,
  workout: { id: string; userId: string; type?: string | null },
  stream: Recording,
  settings: Settings
) {
  const { hrZones, powerZones, updates } = zoneTotals(stream, settings, workout.type)
  const session = event.context?.session?.user
  // A null only hides stored times from this answer; the stored ones stay.
  const saved = Object.fromEntries(Object.entries(updates).filter(([, times]) => times !== null))
  if (
    workout.userId === userId &&
    !session?.isCoaching &&
    !session?.isImpersonating &&
    Object.keys(saved).length
  ) {
    void workoutStreamRepository
      .updateMetadata(workout.id, saved)
      .catch((error) => console.error('Failed to backfill zones:', error))
  }
  return { hrZones, powerZones, updates }
}

export async function importedZoneTimes(userId: string, type: string | null, stream: Recording) {
  const empty = { hrZoneTimes: Prisma.DbNull, powerZoneTimes: Prisma.DbNull }
  if (!stream.heartrate?.length && !stream.watts?.length) return empty
  const settings = await sportSettingsRepository.getForActivityType(userId, type ?? '')
  const { updates } = zoneTotals(
    {
      time: stream.time,
      heartrate: stream.heartrate,
      watts: stream.watts,
      extrasMeta: stream.extrasMeta
    },
    settings,
    type
  )
  return { ...empty, ...updates }
}
