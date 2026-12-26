import { createZoneProfileSnapshot } from '../../shared/structured-workout-contract'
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

function snapshotFromZoneProfile(structure: unknown): Record<string, unknown> | null {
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
      power: zoneProfileSnapshot.power?.ranges || []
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
  const snapshot =
    asSnapshot(input.workout?.lastGenerationSettingsSnapshot) ||
    asSnapshot(input.workout?.createdFromSettingsSnapshot) ||
    snapshotFromZoneProfile(input.workout?.structuredWorkout)

  const thresholds = (snapshot?.thresholds as Record<string, unknown> | undefined) || {}
  // The general FTP is one of cycling. Without a threshold of its own, another sport has none, and
  // its relative targets stay relative.
  const isGeneral = usesGeneralFtp(input.workout?.type || input.type)
  // Snapshots from before that rule can hold it for any sport.
  const profile = snapshot?.profile as Parameters<typeof hasOwnFtp>[0]
  const ftp =
    ((isGeneral || !profile || hasOwnFtp(profile)) && Number(thresholds.ftp)) ||
    (isGeneral && Number(input.explicitFtp)) ||
    ((isGeneral || hasOwnFtp(input.liveSportSettings)) && Number(input.liveSportSettings?.ftp)) ||
    (isGeneral && (Number(input.workout?.user?.ftp) || Number(input.liveUserFtp))) ||
    null

  const sportSettings = snapshot
    ? {
        loadPreference: snapshot.loadPreference ?? null,
        targetPolicy: snapshot.targetPolicy ?? null,
        intervalsHrRangeTolerancePct: (snapshot as any).intervalsHrRangeTolerancePct ?? null,
        lthr: thresholds.lthr ?? input.liveSportSettings?.lthr ?? null,
        maxHr: thresholds.maxHr ?? input.liveSportSettings?.maxHr ?? null,
        thresholdPace: thresholds.thresholdPace ?? null,
        hrZones: (snapshot.zones as any)?.heartRate || [],
        paceZones: (snapshot.zones as any)?.pace || [],
        powerZones: (snapshot.zones as any)?.power || []
      }
    : input.liveSportSettings
      ? {
          loadPreference: input.liveSportSettings.loadPreference ?? null,
          targetPolicy: input.liveSportSettings.targetPolicy ?? null,
          intervalsHrRangeTolerancePct:
            input.liveSportSettings.intervalsHrRangeTolerancePct ?? null,
          lthr: input.liveSportSettings.lthr ?? null,
          maxHr: input.liveSportSettings.maxHr ?? null,
          thresholdPace: input.liveSportSettings.thresholdPace ?? null,
          hrZones: input.liveSportSettings.hrZones || [],
          paceZones: input.liveSportSettings.paceZones || [],
          powerZones: input.liveSportSettings.powerZones || []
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
    (liveSportSettings ? createZoneProfileSnapshot(liveSportSettings) : undefined)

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
