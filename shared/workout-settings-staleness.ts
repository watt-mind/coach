import { indoorFtpFor, withIndoorFtp } from './indoor-ftp'
import { normalizeWorkoutSport } from './workout-support-matrix'

export type SettingsStalenessReason =
  'profile_changed' | 'ftp_changed' | 'lthr_changed' | 'threshold_pace_changed' | 'zones_changed'

export type SettingsStaleness = {
  stale: boolean
  reasons: SettingsStalenessReason[]
  snapshotProfileId: string | null
  liveProfileId: string | null
}

function finiteNumber(value: unknown): number | null {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

/**
 * Whether two sets of watt zones scaled to the same indoor FTP are the same. The general FTP that
 * they were scaled from may have changed: that leaves rounding, and another cap of the open top zone.
 */
function areSameIndoorZones(before: unknown, after: unknown, indoorFtp: number): boolean {
  const [a, b] = [before, after].map((zones) => (Array.isArray(zones) ? zones : []))
  const isSame = (x: unknown, y: unknown) => {
    const [first, second] = [finiteNumber(x) ?? 0, finiteNumber(y) ?? 0]
    return Math.abs(first - second) <= 1 || Math.min(first, second) > 3 * indoorFtp
  }
  return (
    a!.length === b!.length &&
    a!.every(
      (zone, i) =>
        (zone?.name || null) === (b![i]?.name || null) &&
        isSame(zone?.min, b![i]?.min) &&
        isSame(zone?.max, b![i]?.max)
    )
  )
}

function zonesSignature(zones: unknown): string {
  if (!Array.isArray(zones)) return '[]'
  return JSON.stringify(
    zones.map((zone: any) => ({
      name: zone?.name || null,
      min: finiteNumber(zone?.min),
      max: finiteNumber(zone?.max)
    }))
  )
}

/** Compares the frozen generation snapshot against current sport settings. */
export function assessWorkoutSettingsStaleness(input: {
  workoutType?: string | null
  lastGenerationSettingsSnapshot?: unknown
  createdFromSettingsSnapshot?: unknown
  liveSportSettings?: any | null
  liveUserFtp?: number | null
}): SettingsStaleness {
  const snapshot = (input.lastGenerationSettingsSnapshot ||
    input.createdFromSettingsSnapshot ||
    null) as any
  const live = withIndoorFtp(input.liveSportSettings, input.workoutType, input.liveUserFtp)
  if (!snapshot || !live) {
    return {
      stale: false,
      reasons: [],
      snapshotProfileId: snapshot?.profile?.id || null,
      liveProfileId: live?.id || null
    }
  }

  const reasons: SettingsStalenessReason[] = []
  const sport = normalizeWorkoutSport(input.workoutType)
  const snapshotProfileId = snapshot?.profile?.id || null
  const liveProfileId = live?.id || null
  if (snapshotProfileId && liveProfileId && snapshotProfileId !== liveProfileId) {
    reasons.push('profile_changed')
  }

  const snapshotThresholds = snapshot?.thresholds || {}
  const snapshotFtp = finiteNumber(snapshotThresholds.ftp)
  const liveFtp = finiteNumber(live?.ftp) || finiteNumber(input.liveUserFtp)
  if (snapshotFtp && liveFtp && Math.abs(snapshotFtp - liveFtp) >= 1) {
    reasons.push('ftp_changed')
  }

  const snapshotLthr = finiteNumber(snapshotThresholds.lthr)
  const liveLthr = finiteNumber(live?.lthr)
  if (snapshotLthr && liveLthr && Math.abs(snapshotLthr - liveLthr) >= 1) {
    reasons.push('lthr_changed')
  }

  const snapshotThresholdPace = finiteNumber(snapshotThresholds.thresholdPace)
  const liveThresholdPace = finiteNumber(live?.thresholdPace)
  if (
    snapshotThresholdPace &&
    liveThresholdPace &&
    Math.abs(snapshotThresholdPace - liveThresholdPace) > 0.01
  ) {
    reasons.push('threshold_pace_changed')
  }

  const snapshotZones = snapshot?.zones || {}
  if (sport === 'run' || sport === 'swim') {
    if (zonesSignature(snapshotZones.pace) !== zonesSignature(live?.paceZones)) {
      reasons.push('zones_changed')
    }
  } else if (sport === 'ride') {
    const indoorFtp = indoorFtpFor(input.workoutType, live)
    if (
      indoorFtp
        ? !areSameIndoorZones(snapshotZones.power, live?.powerZones, indoorFtp)
        : zonesSignature(snapshotZones.power) !== zonesSignature(live?.powerZones)
    ) {
      reasons.push('zones_changed')
    }
  } else if (zonesSignature(snapshotZones.heartRate) !== zonesSignature(live?.hrZones)) {
    reasons.push('zones_changed')
  }

  return {
    stale: reasons.length > 0,
    reasons,
    snapshotProfileId,
    liveProfileId
  }
}
