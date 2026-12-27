import { getPreferredMetric } from '~/utils/sportSettings'
import { withIndoorFtp } from '#shared/indoor-ftp'
import { pickWorkoutZones } from '#shared/workout-zones'

export function getStructuredWorkoutPayload(workout: any) {
  if (!workout) return null
  if (workout.structuredWorkout && typeof workout.structuredWorkout === 'object') {
    return workout.structuredWorkout
  }
  return workout
}

export function resolveWorkoutChartSportSettings(workout: any, settings?: any) {
  const rootWorkout = workout?.structuredWorkout ? workout : workout?._workoutContext || workout
  // A workout of someone else's public plan brings what its chart needs.
  const sportSettings = withIndoorFtp(settings ?? rootWorkout?.chartThresholds, rootWorkout?.type)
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

  const generated = (key: string) => Number(snapshot?.thresholds?.[key] || snapshot?.[key] || 0)

  const sources = {
    workout: rootWorkout,
    generation: snapshot,
    zoneProfile: zoneSnapshot,
    settings: sportSettings
  }
  const power = pickWorkoutZones('power', sources)
  const heartRate = pickWorkoutZones('heartRate', sources)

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
