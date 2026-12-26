const METERS_PER_UNIT: Record<string, number> = {
  k: 1000,
  km: 1000,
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

/** No one is faster, so a pace that would be is written in seconds. */
const FASTEST_MPS = 25

/**
 * Metres per second of a pace in the unit it declares: `m/s`, `m/min`, or a time per distance such
 * as `/km`, `min/mi`, `sec/km` or `/100yd`. Null for any other unit. A time is in minutes unless
 * the unit says seconds, or the value can only be seconds: some plans store 300 `/km`.
 */
export function paceToMps(value: unknown, unit: unknown): number | null {
  const pace = Number(value)
  if (!Number.isFinite(pace) || pace <= 0) return null
  const text = String(unit || '')
    .toLowerCase()
    .replace(/\s+/g, '')
  if (/^(m\/s|mps|met(re|er)s\/second)$/.test(text)) return pace
  if (/^(m\/min|mpm|met(re|er)s\/minute)$/.test(text)) return pace / 60

  const match = text.match(/^(min(?:s|utes?)?|s(?:ecs?|econds?)?)?\/(\d*)([a-z]+)$/)
  const size = METERS_PER_UNIT[match?.[3] || '']
  // "/m" says nothing: it may stand for a mile, a minute or a metre.
  if (!match || !size || (size <= 1 && !Number(match[2]))) return null
  const meters = (Number(match[2]) || 1) * size
  const isSeconds = match[1]?.startsWith('s') || pace > Math.max(10, meters / FASTEST_MPS)
  return meters / (isSeconds ? pace : pace * 60)
}
