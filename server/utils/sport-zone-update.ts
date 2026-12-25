import {
  buildHrZonesFromThreshold,
  buildPaceZonesFromThreshold,
  buildPowerZonesFromFtp
} from '../../shared/sport-zones'
import {
  calculateHrZones,
  calculatePaceZones,
  calculatePowerZones,
  calculateProfileHrZones
} from './zones'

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

/** In m/s; the tolerance is how far stored bounds may be from the calculated ones. */
const PACE_ZONE_MODELS: { build: (pace: number) => ZoneList; tolerance: number }[] = [
  // Older zones start 0.01 above the one before, and can be rounded
  { build: calculatePaceZones, tolerance: 0.02 },
  // The sport settings page stores exactly what it calculates
  { build: buildPaceZonesFromThreshold, tolerance: 0.006 }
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
    ),
    paceZones: resolvePaceZones(existing, setting)
  }
}

function resolvePaceZones(existing: any, { thresholdPace, paceZones: sent }: any) {
  const isChanged =
    thresholdPace !== undefined &&
    Math.abs((thresholdPace ?? 0) - (existing.thresholdPace ?? 0)) > 0.001
  if (!isChanged || (sent && !sameZones(sent, existing.paceZones ?? []))) return sent || undefined
  // `sent` has the stored bounds here, but it may carry new names.
  const profile = { ...existing, paceZones: sent ?? existing.paceZones }
  return movePaceZones(profile, thresholdPace) ?? (sent || undefined)
}

/**
 * The pace zones of a profile for a new pace in m/s, in the model that calculated them and with the
 * names the athlete gave them; none without a pace. Undefined for custom zones, which are kept.
 */
export function movePaceZones(
  profile: { paceZones?: unknown; thresholdPace?: number | null },
  newPace: number | null
) {
  const stored: any[] = Array.isArray(profile.paceZones) ? profile.paceZones : []
  const model =
    stored.length === 0
      ? PACE_ZONE_MODELS[0]
      : PACE_ZONE_MODELS.find(({ build, tolerance }) => {
          const calculated = profile.thresholdPace ? build(profile.thresholdPace) : []
          return (
            stored.length === calculated.length &&
            stored.every(
              (zone, i) =>
                Math.abs(Number(zone?.min) - calculated[i]!.min) < tolerance &&
                Math.abs(Number(zone?.max) - calculated[i]!.max) < tolerance
            )
          )
        })
  if (model && !newPace) return []
  return model
    ?.build(newPace!)
    .map((zone, i) => ({ ...zone, name: (stored[i]?.name as string | undefined) ?? zone.name }))
}
