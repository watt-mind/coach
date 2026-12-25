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

/**
 * Upper bounds of the zones that Intervals.icu proposes. An import stores them as absolute values, the
 * power ones up to 999 % of FTP, and starts each zone at the end of the one before.
 */
const IMPORTED_POWER_BOUNDS = ({ ftp }: any): number[] =>
  ftp ? [55, 75, 90, 105, 120, 150, 999].map((percent) => Math.round((percent / 100) * ftp)) : []
const IMPORTED_HR_BOUNDS = ({ lthr, maxHr }: any): number[] =>
  lthr ? buildHrZonesFromThreshold(lthr, maxHr).map((zone) => zone.max) : []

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
 * Imported zones for new thresholds, with their names. Undefined unless every bound is where the
 * proposed percentages put it: at a low threshold almost any typed bound is some whole percentage, so
 * other sets are taken for the athlete's own.
 */
function moveImportedZones(
  bounds: (setting: any) => number[],
  stored: any,
  existing: any,
  thresholds: any
) {
  if (!Array.isArray(stored) || stored.length === 0) return undefined
  const old = bounds(existing)
  const isImported =
    stored.length === old.length &&
    stored.every(
      (zone, i) =>
        zone?.min === (i === 0 ? 0 : stored[i - 1].max) && Math.abs(zone.max - old[i]!) <= 1
    )
  const moved = isImported ? bounds(thresholds) : []
  if (moved.length === 0) return undefined
  let min = 0
  return stored.map((zone, i) => {
    const max = Math.max(moved[i]!, min)
    const next = { ...zone, min, max }
    min = max
    return next
  })
}

/** Which zones of a profile stayed where they were although their threshold changed. */
export function findUnmovedZones(before: any, after: any) {
  const isUnmoved = (zones: string, ...thresholds: string[]) =>
    before?.[zones]?.length > 0 &&
    sameZones(before[zones], after?.[zones]) &&
    thresholds.some((key) => Math.abs((before[key] ?? 0) - (after[key] ?? 0)) > 0.001)
  return [
    ...(isUnmoved('powerZones', 'ftp') ? ['power'] : []),
    ...(isUnmoved('hrZones', 'lthr', 'maxHr') ? ['heart rate'] : []),
    ...(isUnmoved('paceZones', 'thresholdPace') ? ['pace'] : [])
  ]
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

  const resolve = (
    sent: any,
    stored: any,
    models: ZoneModel[],
    importedBounds: (setting: any) => number[],
    isChanged: boolean
  ) => {
    if (!isChanged || (sent && !sameZones(sent, stored))) return sent || undefined
    const calculated = (findZoneModel(models, stored, existing)?.(thresholds) ??
      moveImportedZones(importedBounds, stored, existing, thresholds)) as ZoneList | undefined
    if (!calculated) return sent || undefined
    // `sent` has the stored bounds here, but it may carry new names.
    return calculated.map((zone, i) =>
      sent?.[i] && sent[i].name !== stored?.[i]?.name ? { ...zone, name: sent[i].name } : zone
    )
  }

  return {
    powerZones: resolve(
      setting.powerZones,
      existing.powerZones,
      POWER_ZONE_MODELS,
      IMPORTED_POWER_BOUNDS,
      changed('ftp')
    ),
    hrZones: resolve(
      setting.hrZones,
      existing.hrZones,
      HR_ZONE_MODELS,
      IMPORTED_HR_BOUNDS,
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
