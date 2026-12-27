import { getPreferredMetric } from '~/utils/sportSettings'
import { withIndoorFtp } from '#shared/indoor-ftp'

export function getStructuredWorkoutPayload(workout: any) {
  if (!workout) return null
  if (workout.structuredWorkout && typeof workout.structuredWorkout === 'object') {
    return workout.structuredWorkout
  }
  return workout
}

type ZoneSet = { threshold?: unknown; zones?: unknown }

/** The first threshold that has zones, with these zones; else the first zones there are. */
function pickZoneSet(sets: (ZoneSet | false)[]): { threshold: number; zones: any[] } {
  const known = sets.flatMap((set) =>
    set && Array.isArray(set.zones) && set.zones.length
      ? [{ threshold: Number(set.threshold) || 0, zones: set.zones as any[] }]
      : []
  )
  return known.find((set) => set.threshold > 0) || known[0] || { threshold: 0, zones: [] }
}

export function resolveWorkoutChartSportSettings(workout: any, settings?: any) {
  const rootWorkout = workout?.structuredWorkout ? workout : workout?._workoutContext || workout
  const sportSettings = withIndoorFtp(settings, rootWorkout?.type)
  const structure = getStructuredWorkoutPayload(rootWorkout)
  const zoneSnapshot = structure?.zoneProfileSnapshot || null
  const snapshot =
    rootWorkout?.lastGenerationSettingsSnapshot ||
    rootWorkout?.generationSettingsSnapshot ||
    rootWorkout?.createdFromSettingsSnapshot ||
    null

  const merged = {
    ...(sportSettings || {}),
    ...(snapshot || {})
  }

  const isDone =
    rootWorkout?.completed === true ||
    rootWorkout?.completionStatus === 'COMPLETED' ||
    rootWorkout?.status === 'completed_plan'
  const generated = (key: string) => Number(snapshot?.thresholds?.[key] || snapshot?.[key] || 0)

  // Zones hold watts and bpm, so they only fit the threshold they were captured with. A workout
  // whose thresholds were captured by its generation keeps both, as its export does. Others follow
  // the current settings until they are done.
  const power = pickZoneSet([
    { threshold: generated('ftp'), zones: snapshot?.zones?.power || snapshot?.powerZones },
    isDone && {
      threshold: zoneSnapshot?.power?.thresholdWatts,
      zones: zoneSnapshot?.power?.ranges
    },
    { threshold: sportSettings?.ftp, zones: sportSettings?.powerZones },
    { threshold: 0, zones: zoneSnapshot?.power?.ranges }
  ])
  const heartRate = pickZoneSet([
    { threshold: generated('lthr'), zones: snapshot?.zones?.heartRate || snapshot?.hrZones },
    isDone && {
      threshold: zoneSnapshot?.heartRate?.thresholdBpm,
      zones: zoneSnapshot?.heartRate?.ranges
    },
    { threshold: sportSettings?.lthr, zones: sportSettings?.hrZones },
    { threshold: 0, zones: zoneSnapshot?.heartRate?.ranges }
  ])

  return {
    ...merged,
    ftp: power.threshold || Number(sportSettings?.ftp || 0),
    lthr: heartRate.threshold || Number(sportSettings?.lthr || 0),
    maxHr: generated('maxHr') || Number(sportSettings?.maxHr || 0),
    // Pace targets are stored as speeds, which refer to the threshold and zones stored with them.
    thresholdPace: Number(
      zoneSnapshot?.pace?.thresholdMps ||
        generated('thresholdPace') ||
        sportSettings?.thresholdPace ||
        0
    ),
    hrZones: heartRate.zones,
    powerZones: power.zones,
    paceZones:
      [
        zoneSnapshot?.pace?.ranges,
        snapshot?.zones?.pace,
        snapshot?.paceZones,
        sportSettings?.paceZones
      ].find((zones) => Array.isArray(zones)) || [],
    targetPolicy:
      snapshot?.targetPolicy || sportSettings?.targetPolicy || merged.targetPolicy || undefined,
    loadPreference:
      snapshot?.loadPreference ||
      sportSettings?.loadPreference ||
      merged.loadPreference ||
      undefined
  }
}

export function getWorkoutChartPreference(
  workout: any,
  sportSettings: any,
  availableData: { hasHr: boolean; hasPower: boolean; hasPace?: boolean }
): 'hr' | 'power' | 'pace' {
  const effectiveSettings = resolveWorkoutChartSportSettings(workout, sportSettings)
  return getPreferredMetric(effectiveSettings, availableData)
}
