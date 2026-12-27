import {
  buildHrZonesFromThreshold,
  legacySettingsHrZones,
  buildPaceZonesFromThreshold,
  buildPowerZonesFromFtp
} from '../../shared/sport-zones'
import {
  calculateHrZones,
  legacyHrZones,
  calculatePaceZones,
  calculatePowerZones,
  calculateProfileHrZones
} from './zones'

export const sameZones = (a: any, b: any) =>
  Array.isArray(a) &&
  Array.isArray(b) &&
  a.length === b.length &&
  a.every((zone, i) => zone?.min === b[i]?.min && zone?.max === b[i]?.max)

type ZoneList = { name: string; min: number; max: number }[]
type ZoneModel = (setting: any, legacy?: boolean) => ZoneList

const POWER_ZONE_MODELS: ZoneModel[] = [
  ({ ftp }) => (ftp ? calculatePowerZones(ftp) : []),
  ({ ftp }) => (ftp ? buildPowerZonesFromFtp(ftp) : [])
]
const HR_ZONE_MODELS: ZoneModel[] = [
  ({ lthr, maxHr }, legacy) =>
    legacy
      ? legacyHrZones(lthr || (maxHr ? Math.round(maxHr * 0.9) : null), maxHr)
      : calculateProfileHrZones(lthr, maxHr),
  // The max HR model, stored for profiles without a threshold heart rate
  ({ lthr, maxHr }, legacy) =>
    (legacy ? legacyHrZones : calculateHrZones)(lthr ?? null, maxHr ?? null),
  ({ lthr, maxHr }, legacy) =>
    (legacy ? legacySettingsHrZones : buildHrZonesFromThreshold)(lthr, maxHr)
]

/**
 * Upper bounds of the zones that Intervals.icu proposes. An import stores them as absolute values, the
 * power ones up to 999 % of FTP, and starts each zone at the end of the one before.
 */
const IMPORTED_POWER_BOUNDS = ({ ftp }: any): number[] =>
  ftp ? [55, 75, 90, 105, 120, 150, 999].map((percent) => Math.round((percent / 100) * ftp)) : []
const IMPORTED_HR_BOUNDS = ({ lthr, maxHr }: any, legacy = false): number[] =>
  lthr
    ? (legacy ? legacySettingsHrZones : buildHrZonesFromThreshold)(lthr, maxHr).map(
        (zone) => zone.max
      )
    : []

/** In m/s; the tolerance is how far stored bounds may be from the calculated ones. */
const PACE_ZONE_MODELS: { build: (pace: number) => ZoneList; tolerance: number }[] = [
  // Older zones start 0.01 above the one before, and can be rounded
  { build: calculatePaceZones, tolerance: 0.02 },
  // The sport settings page stores exactly what it calculates
  { build: buildPaceZonesFromThreshold, tolerance: 0.006 }
]

/**
 * Zones for new thresholds in the model that calculated the stored ones, with the names the athlete
 * gave them. Undefined for a custom set.
 */
function moveCalculatedZones(models: ZoneModel[], stored: any, existing: any, thresholds: any) {
  if (!Array.isArray(stored) || stored.length === 0) return models[0]!(thresholds)
  for (const model of models) {
    const old = model(existing)
    if (stored.length !== old.length) continue
    const isRenamed: boolean[] = stored.map((zone, i) => zone?.name !== old[i]!.name)
    // Zones saved with older rounding can be off by one. In a renamed set that may be a typed bound.
    const clearingPower = models === POWER_ZONE_MODELS && thresholds.ftp == null
    const tolerance: number = clearingPower || isRenamed.includes(true) ? 0 : 1
    const isCalculated = stored.every(
      (zone, i) =>
        Math.abs(Number(zone?.min) - old[i]!.min) <= tolerance &&
        Math.abs(Number(zone?.max) - old[i]!.max) <= tolerance
    )
    if (!isCalculated && !(models === HR_ZONE_MODELS && sameZones(stored, model(existing, true))))
      continue
    const moved = model(thresholds)
    if (tolerance === 1 || moved.length === 0) return moved
    // With another number of zones the names would belong to other efforts.
    if (moved.length !== stored.length) return undefined
    return moved.map((zone, i) =>
      isRenamed[i] ? { ...zone, name: stored[i].name ?? zone.name } : zone
    )
  }
  return undefined
}

/**
 * Imported zones for new thresholds, with their names; none without a threshold. Undefined unless
 * every bound is where the proposed percentages put it: at a low threshold almost any typed bound is
 * some whole percentage, so other sets are taken for the athlete's own.
 */
function moveImportedZones(
  bounds: (setting: any) => number[],
  stored: any,
  existing: any,
  thresholds: any
) {
  if (!Array.isArray(stored) || stored.length === 0) return undefined
  const old = bounds(existing)
  const tolerance = bounds === IMPORTED_POWER_BOUNDS && thresholds.ftp == null ? 0 : 1
  const matches = (expected: number[], margin: number) =>
    stored.length === expected.length &&
    stored.every(
      (zone, i) =>
        zone?.min === (i === 0 ? 0 : stored[i - 1].max) &&
        Math.abs(zone.max - expected[i]!) <= margin
    )
  if (
    !matches(old, tolerance) &&
    !(bounds === IMPORTED_HR_BOUNDS && matches(IMPORTED_HR_BOUNDS(existing, true), 0))
  )
    return undefined
  const moved = bounds(thresholds)
  if (moved.length === 0) return []
  let min = 0
  return stored.map((zone, i) => {
    const max = Math.max(moved[i]!, min)
    const next = { ...zone, min, max }
    min = max
    return next
  })
}

const ZONE_THRESHOLDS = {
  powerZones: ['ftp'],
  hrZones: ['lthr', 'maxHr'],
  paceZones: ['thresholdPace']
} as const
type ZoneKey = keyof typeof ZONE_THRESHOLDS

/**
 * The profile to calculate new zones from. Zones that went away with their threshold are kept in
 * `zoneConfiguration.clearedZones` with the thresholds they belonged to, so that a threshold entered
 * again brings back their model and names.
 */
function withClearedZones(existing: any, key: ZoneKey) {
  const cleared = existing.zoneConfiguration?.clearedZones?.[key]
  return cleared && !existing[key]?.length ? { ...existing, ...cleared } : existing
}

/**
 * The `zoneConfiguration` to store with updated zones, or undefined to leave it. `clearedZones`
 * belongs to the server: clients send back the one they loaded, which can be older.
 */
export function resolveZoneConfiguration(
  existing: any,
  setting: any,
  zones: Partial<Record<ZoneKey, any>>
) {
  const { clearedZones: before, ...stored } = existing?.zoneConfiguration ?? {}
  const cleared: Record<string, any> = {}
  for (const key of Object.keys(ZONE_THRESHOLDS) as ZoneKey[]) {
    if (zones[key]?.length !== 0 || !existing?.[key]?.length) continue
    const thresholds = ZONE_THRESHOLDS[key].map((name) => [name, existing[name] ?? null])
    cleared[key] = { [key]: existing[key], ...Object.fromEntries(thresholds) }
  }
  const sent = setting.zoneConfiguration
  if (!sent && Object.keys(cleared).length === 0) return undefined

  const { clearedZones: _loaded, ...configuration } = sent || stored
  const clearedZones = { ...before, ...cleared }
  return Object.keys(clearedZones).length > 0 ? { ...configuration, clearedZones } : configuration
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
    key: 'powerZones' | 'hrZones',
    models: ZoneModel[],
    importedBounds: (setting: any) => number[],
    isChanged: boolean
  ) => {
    const sent = setting[key]
    const stored = existing[key]
    if (!isChanged || (sent && !sameZones(sent, stored ?? []))) return sent || undefined
    const base = withClearedZones(existing, key)
    const calculated = (moveCalculatedZones(models, base[key], base, thresholds) ??
      moveImportedZones(importedBounds, base[key], base, thresholds) ??
      // Nothing is stored, so there are no zones of the athlete to keep
      (base === existing ? undefined : models[0]!(thresholds))) as ZoneList | undefined
    if (!calculated) return sent || undefined
    // `sent` has the stored bounds here, but it may carry new names.
    return calculated.map((zone, i) =>
      sent?.[i] && sent[i].name !== stored?.[i]?.name ? { ...zone, name: sent[i].name } : zone
    )
  }

  return {
    powerZones: resolve('powerZones', POWER_ZONE_MODELS, IMPORTED_POWER_BOUNDS, changed('ftp')),
    hrZones: resolve(
      'hrZones',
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
  const base = withClearedZones(existing, 'paceZones')
  const profile = { ...base, paceZones: sent?.length ? sent : base.paceZones }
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
