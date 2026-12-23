import { buildHrZonesFromThreshold, buildPowerZonesFromFtp } from '../../shared/sport-zones'
import { calculateHrZones, calculatePowerZones, calculateProfileHrZones } from './zones'

const sameZones = (a: any, b: any) =>
  Array.isArray(a) &&
  Array.isArray(b) &&
  a.length === b.length &&
  a.every((zone, i) => zone?.min === b[i]?.min && zone?.max === b[i]?.max)

type ZoneList = { name: string; min: number; max: number }[]
type ZoneModel = (setting: any) => ZoneList

const POWER_ZONE_MODELS: ZoneModel[] = [
  ({ ftp }) => (ftp ? calculatePowerZones(ftp) : []),
  ({ ftp }) => (ftp ? buildPowerZonesFromFtp(ftp) : [])
]
const HR_ZONE_MODELS: ZoneModel[] = [
  ({ lthr, maxHr }) => calculateProfileHrZones(lthr, maxHr),
  // The max HR model, stored for profiles without a threshold heart rate
  ({ lthr, maxHr }) => calculateHrZones(lthr ?? null, maxHr ?? null),
  ({ lthr, maxHr }) => (lthr || maxHr ? buildHrZonesFromThreshold(lthr, maxHr) : [])
]

/** The model that calculated the stored zones, or undefined for a custom set. */
function findZoneModel(models: ZoneModel[], stored: any, existing: any) {
  if (!Array.isArray(stored) || stored.length === 0) return models[0]
  return models.find((model) => {
    const calculated = model(existing)
    // Zones saved with older rounding can be off by one
    return (
      stored.length === calculated.length &&
      stored.every(
        (zone, i) =>
          zone?.name === calculated[i]!.name &&
          Math.abs(Number(zone?.min) - calculated[i]!.min) <= 1 &&
          Math.abs(Number(zone?.max) - calculated[i]!.max) <= 1
      )
    )
  })
}

/**
 * Zones to store for an update. Clients may send a new threshold without zones or with the
 * old ones. Calculated zones then follow the threshold; custom zones are kept.
 */
export function resolveZonesForUpdate(existing: any, setting: any) {
  const pick = (key: string) => (setting[key] === undefined ? existing[key] : setting[key])
  const thresholds = { ftp: pick('ftp'), lthr: pick('lthr'), maxHr: pick('maxHr') }
  const changed = (key: keyof typeof thresholds) =>
    (thresholds[key] ?? null) !== (existing[key] ?? null)

  const resolve = (sent: any, stored: any, models: ZoneModel[], isChanged: boolean) => {
    if (!isChanged || (sent && !sameZones(sent, stored))) return sent || undefined
    const calculated = findZoneModel(models, stored, existing)?.(thresholds)
    if (!calculated) return sent || undefined
    // `sent` has the stored bounds here, but it may carry new names.
    return calculated.map((zone, i) =>
      sent?.[i] && sent[i].name !== stored?.[i]?.name ? { ...zone, name: sent[i].name } : zone
    )
  }

  return {
    powerZones: resolve(setting.powerZones, existing.powerZones, POWER_ZONE_MODELS, changed('ftp')),
    hrZones: resolve(
      setting.hrZones,
      existing.hrZones,
      HR_ZONE_MODELS,
      changed('lthr') || changed('maxHr')
    )
  }
}
