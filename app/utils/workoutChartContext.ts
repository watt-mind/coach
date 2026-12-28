import { getPreferredMetric } from '~/utils/sportSettings'
import { withIndoorFtp } from '#shared/indoor-ftp'
import { hasOwnFtp, usesGeneralFtp } from '#shared/workout-support-matrix'
import { pickWorkoutZones } from '#shared/workout-zones'

export function getStructuredWorkoutPayload(workout: any) {
  if (!workout) return null
  if (workout.structuredWorkout && typeof workout.structuredWorkout === 'object') {
    return workout.structuredWorkout
  }
  return workout
}

/**
 * Percentage targets refer to the threshold that the generation captured, also where it captured no
 * zones. Zones of another threshold are scaled to it, so that they keep their shares.
 */
function atCapturedThreshold(picked: { threshold: number; zones: any[] }, captured: number) {
  if (!captured || captured === picked.threshold) return picked
  if (!picked.threshold) return { threshold: captured, zones: picked.zones }
  const scale = (value: unknown) => Math.round((Number(value) * captured) / picked.threshold)
  return {
    threshold: captured,
    zones: picked.zones.map((zone) => ({ ...zone, min: scale(zone.min), max: scale(zone.max) }))
  }
}

function getRootWorkout(workout: any) {
  return workout?.structuredWorkout ? workout : workout?._workoutContext || workout
}

/** As in the exports: another sport takes no FTP from a profile that only has the cycling one. */
function hasForeignFtp(workout: any, settings: any) {
  return Boolean(settings) && !usesGeneralFtp(getRootWorkout(workout)?.type) && !hasOwnFtp(settings)
}

/** The sport settings without an FTP and watt zones of another sport. */
function withoutForeignFtp(workout: any, settings: any) {
  return hasForeignFtp(workout, settings) ? { ...settings, ftp: null, powerZones: [] } : settings
}

/** The athlete's general FTP is the cycling one, so only cycling may fall back to it. */
export function chartUserFtp(workout: any, userFtp?: number) {
  return usesGeneralFtp(getRootWorkout(workout)?.type) ? userFtp : undefined
}

export function resolveWorkoutChartSportSettings(workout: any, settings?: any) {
  const rootWorkout = getRootWorkout(workout)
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
    settings: withoutForeignFtp(rootWorkout, sportSettings)
  }
  // As in the exports: another sport does not take a captured cycling FTP, nor its zones
  const profile = snapshot?.profile
  const isForeignFtp = !usesGeneralFtp(rootWorkout?.type) && profile && !hasOwnFtp(profile)
  const isForeignProfile = hasForeignFtp(rootWorkout, sportSettings)
  const powerSources = isForeignProfile
    ? {
        ...sources,
        zoneProfile: { power: { ...zoneSnapshot?.power, thresholdWatts: null } }
      }
    : sources
  const power = isForeignFtp
    ? pickWorkoutZones('power', { ...powerSources, generation: null })
    : atCapturedThreshold(pickWorkoutZones('power', powerSources), generated('ftp'))
  const heartRate = atCapturedThreshold(pickWorkoutZones('heartRate', sources), generated('lthr'))

  return {
    ...merged,
    ftp: power.threshold || Number(sources.settings?.ftp || 0),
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
