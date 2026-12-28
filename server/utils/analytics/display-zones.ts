import {
  calculateHrZones,
  calculatePaceZones,
  calculatePowerZones,
  identifyZone,
  type Zone
} from '../zones'
import { WHOLE_NUMBER_OFFSET } from '../stream-plausibility'

interface ZoneProfile {
  ftp?: number | null
  lthr?: number | null
  maxHr?: number | null
  thresholdPace?: number | null
  powerZones?: unknown
  hrZones?: unknown
  paceZones?: unknown
}

const ownZones = (zones: unknown) =>
  Array.isArray(zones) && zones.length > 0 ? (zones as Zone[]) : null

/** The zones a chart shows: the athlete's own, else those of the threshold, else none. */
export function resolveDisplayZones(
  settings: ZoneProfile | null | undefined,
  user?: Pick<ZoneProfile, 'ftp' | 'lthr' | 'maxHr'> | null
) {
  const ftp = settings?.ftp || user?.ftp || null
  return {
    power: ownZones(settings?.powerZones) ?? (ftp ? calculatePowerZones(ftp) : []),
    hr:
      ownZones(settings?.hrZones) ??
      calculateHrZones(
        settings?.lthr || user?.lthr || null,
        settings?.maxHr || user?.maxHr || null
      ),
    pace: ownZones(settings?.paceZones) ?? calculatePaceZones(settings?.thresholdPace || null)
  }
}

/**
 * The zone a sample counts in, or -1. A recorded 0 W is coasting; a heart rate or speed of 0 is a
 * sensor gap or a stop.
 */
export function sampleZoneIndex(
  value: number | null | undefined,
  zones: Zone[],
  type: 'power' | 'hr' | 'pace'
) {
  if (
    value === null ||
    value === undefined ||
    !(type === 'power' ? value >= 0 : value > WHOLE_NUMBER_OFFSET)
  ) {
    return -1
  }
  const zone = identifyZone(value, zones)
  return zone ? zones.indexOf(zone) : -1
}
