import { createZoneProfileSnapshot } from '../../shared/structured-workout-contract'
import { indoorPowerRanges, withIndoorFtp } from '../../shared/indoor-ftp'
import { hasOwnFtp, usesGeneralFtp } from './workout-ftp'

export type PlannedWorkoutExportSource = {
  type?: string | null
  lastGenerationSettingsSnapshot?: unknown
  createdFromSettingsSnapshot?: unknown
  structuredWorkout?: unknown
  user?: { ftp?: number | null } | null
}

export type WorkoutExportContext = {
  /** null when unknown: exports omit what would need it rather than assume one */
  ftp: number | null
  generationSettingsSnapshot: Record<string, unknown> | null
  sportSettings: Record<string, unknown> | null
}

function asSnapshot(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function snapshotFromZoneProfile(
  structure: unknown,
  type: string | null | undefined,
  indoorFtp: number | null | undefined
): Record<string, unknown> | null {
  const zoneProfileSnapshot = (structure as any)?.zoneProfileSnapshot
  if (!zoneProfileSnapshot || typeof zoneProfileSnapshot !== 'object') return null
  return {
    thresholds: {
      thresholdPace: zoneProfileSnapshot.pace?.thresholdMps ?? null,
      lthr: null,
      ftp: null,
      maxHr: null
    },
    zones: {
      pace: zoneProfileSnapshot.pace?.ranges || [],
      heartRate: zoneProfileSnapshot.heartRate?.ranges || [],
      // The export goes by the current FTP, so zones captured with the general one are moved to it
      power: indoorPowerRanges(zoneProfileSnapshot.power, type, indoorFtp)
    }
  }
}

/** Resolves frozen export thresholds from generation snapshots, not live user settings. */
export function resolveWorkoutExportContext(input: {
  /** Needed only where the workout does not say it. */
  type?: string | null
  workout?: PlannedWorkoutExportSource | null
  liveSportSettings?: any | null
  liveUserFtp?: number | null
  explicitFtp?: number | null
}): WorkoutExportContext {
  const type = input.workout?.type || input.type
  const liveSportSettings = withIndoorFtp(
    input.liveSportSettings,
    type,
    input.workout?.user?.ftp || input.liveUserFtp
  )
  const snapshot =
    asSnapshot(input.workout?.lastGenerationSettingsSnapshot) ||
    asSnapshot(input.workout?.createdFromSettingsSnapshot) ||
    snapshotFromZoneProfile(
      input.workout?.structuredWorkout,
      type,
      input.liveSportSettings?.indoorFtp
    )

  const thresholds = (snapshot?.thresholds as Record<string, unknown> | undefined) || {}
  // The general FTP is one of cycling. Without a threshold of its own, another sport has none, and
  // its relative targets stay relative.
  const isGeneral = usesGeneralFtp(type)
  // Snapshots from before that rule can hold it for any sport.
  const profile = snapshot?.profile as Parameters<typeof hasOwnFtp>[0]
  const ftp =
    ((isGeneral || !profile || hasOwnFtp(profile)) && Number(thresholds.ftp)) ||
    (isGeneral && Number(input.explicitFtp)) ||
    ((isGeneral || hasOwnFtp(liveSportSettings)) && Number(liveSportSettings?.ftp)) ||
    (isGeneral && (Number(input.workout?.user?.ftp) || Number(input.liveUserFtp))) ||
    null

  const sportSettings = snapshot
    ? {
        loadPreference: snapshot.loadPreference ?? null,
        targetPolicy: snapshot.targetPolicy ?? null,
        intervalsHrRangeTolerancePct: (snapshot as any).intervalsHrRangeTolerancePct ?? null,
        lthr: thresholds.lthr ?? liveSportSettings?.lthr ?? null,
        maxHr: thresholds.maxHr ?? liveSportSettings?.maxHr ?? null,
        thresholdPace: thresholds.thresholdPace ?? null,
        hrZones: (snapshot.zones as any)?.heartRate || [],
        paceZones: (snapshot.zones as any)?.pace || [],
        powerZones: (snapshot.zones as any)?.power || []
      }
    : liveSportSettings
      ? {
          loadPreference: liveSportSettings.loadPreference ?? null,
          targetPolicy: liveSportSettings.targetPolicy ?? null,
          intervalsHrRangeTolerancePct: liveSportSettings.intervalsHrRangeTolerancePct ?? null,
          lthr: liveSportSettings.lthr ?? null,
          maxHr: liveSportSettings.maxHr ?? null,
          thresholdPace: liveSportSettings.thresholdPace ?? null,
          hrZones: liveSportSettings.hrZones || [],
          paceZones: liveSportSettings.paceZones || [],
          powerZones: liveSportSettings.powerZones || []
        }
      : null

  // The converters fall back to the snapshot's FTP, which must then be one of this sport too.
  const isForeignFtp = !isGeneral && profile && !hasOwnFtp(profile)

  return {
    ftp: ftp && ftp > 0 ? ftp : null,
    generationSettingsSnapshot: isForeignFtp
      ? { ...snapshot, thresholds: { ...thresholds, ftp: null } }
      : snapshot,
    sportSettings
  }
}

export function buildExportOptionsFromPlannedWorkout(
  workout: PlannedWorkoutExportSource & {
    title: string
    description?: string | null
    type?: string | null
    durationSec?: number | null
    distanceMeters?: number | null
  },
  liveSportSettings?: any | null
) {
  const zoneProfileSnapshot =
    (workout.structuredWorkout as any)?.zoneProfileSnapshot ||
    (liveSportSettings
      ? createZoneProfileSnapshot(withIndoorFtp(liveSportSettings, workout.type, workout.user?.ftp))
      : undefined)

  return {
    workout,
    liveSportSettings,
    zoneProfileSnapshot,
    title: workout.title,
    description: workout.description || '',
    type: workout.type,
    durationSec: workout.durationSec,
    distanceMeters: workout.distanceMeters
  }
}
