const METERS_PER_UNIT: Record<string, number> = {
  k: 1000,
  km: 1000,
  kms: 1000,
  kilometer: 1000,
  kilometre: 1000,
  mi: 1609.344,
  mile: 1609.344,
  miles: 1609.344,
  m: 1,
  mtr: 1,
  meters: 1,
  metres: 1,
  y: 0.9144,
  yd: 0.9144,
  yds: 0.9144,
  yards: 0.9144
}

/** Speeds, which go up as the athlete goes faster, in metres per second. */
const MPS_PER_SPEED: [RegExp, number][] = [
  [/^(m\/s|mps|met(re|er)s\/second)$/, 1],
  [/^(m\/min|mpm|met(re|er)s\/minute)$/, 1 / 60],
  [/^((?:km|kilomet(?:er|re)s?)\/(?:hr?|hour)|kmh|kph)$/, 1 / 3.6],
  [/^(mi\/hr?|miles?\/hour|mph)$/, 0.44704]
]

const unitText = (unit: unknown) =>
  String(unit || '')
    .toLowerCase()
    .replace(/\s*\bper\b\s*/, '/')
    .replace(/\s+/g, '')

const speedFactor = (unit: unknown) =>
  MPS_PER_SPEED.find(([pattern]) => pattern.test(unitText(unit)))?.[1]

/** Whether a unit is a speed, not a time per distance. */
export const isSpeedUnit = (unit: unknown) => speedFactor(unit) !== undefined

export const isAbsolutePaceUnit = (unit: unknown) =>
  unitText(unit).includes('/') || isSpeedUnit(unit)

export function isLegacyPaceSpeed(value: number, units: string | null): boolean {
  return (!units || units.toLowerCase() === 'pace') && value > 1.5 && value < 8
}

export function isRelativePaceUnit(unit: string) {
  return [
    'pace',
    '%pace',
    '%',
    'relative',
    'threshold_pace',
    'percentpace',
    '%threshold',
    '%ofthreshold',
    '%css',
    'pct',
    'percent'
  ].includes(unitText(unit))
}

/** No one is faster, so a pace that would be is written in seconds. */
const FASTEST_MPS = 25

/**
 * Metres per second of a pace in the unit it declares: a speed such as `m/s`, or a time per
 * distance such as `/km`, `min/mi`, `sec/km` or `/100yd`. Null for any other unit. A time is in
 * minutes unless the unit says seconds, or the value can only be seconds: some plans store 300
 * `/km`.
 */
export function paceToMps(value: unknown, unit: unknown): number | null {
  const pace = Number(typeof value === 'string' ? value.replace(',', '.') : value)
  if (!Number.isFinite(pace) || pace <= 0) return null
  const factor = speedFactor(unit)
  if (factor) return pace * factor

  const match = unitText(unit).match(/^(min(?:s|utes?)?|s(?:ecs?|econds?)?)?\/(\d*)([a-z]+)$/)
  const size = METERS_PER_UNIT[match?.[3] || '']
  // "/m" says nothing: it may stand for a mile, a minute or a metre.
  if (!match || !size || (size <= 1 && !Number(match[2]))) return null
  const meters = (Number(match[2]) || 1) * size
  const isSeconds = match[1]?.startsWith('s') || pace > Math.max(10, meters / FASTEST_MPS)
  return meters / (isSeconds ? pace : pace * 60)
}
