export type PaceDisplayUnit = 'PER_KM' | 'PER_MILE' | 'PER_500M' | 'PER_250M'

export function paceUnitDistanceMeters(unit: PaceDisplayUnit) {
  if (unit === 'PER_MILE') return 1609.344
  if (unit === 'PER_500M') return 500
  if (unit === 'PER_250M') return 250
  return 1000
}

/**
 * The speed in m/s for typed text: `min:sec` is a pace in `unit`, a bare number is already m/s.
 * A decimal comma counts as a point. Null when the text is neither.
 */
export function parsePaceText(value: string, unit: PaceDisplayUnit): number | null {
  const raw = value.trim().replace(',', '.')

  const pace = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(raw)
  if (pace) {
    const seconds = Number(pace[1]) * 60 + Number(pace[2])
    return seconds > 0 ? paceUnitDistanceMeters(unit) / seconds : null
  }

  if (!/^\d*\.?\d+$/.test(raw)) return null
  const speed = Number(raw)
  return speed > 0 ? speed : null
}

const paceText = (totalSeconds: number) =>
  `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`

/**
 * A range of speeds as the paces in `unit`. The ends are rounded inwards, so that both can be
 * typed and are accepted.
 */
export function paceRangeText(minMps: number, maxMps: number, unit: PaceDisplayUnit) {
  const meters = paceUnitDistanceMeters(unit)
  return {
    fastest: paceText(Math.ceil(meters / maxMps)),
    slowest: paceText(Math.floor(meters / minMps))
  }
}

/** The default pace zones end the fastest one at 20 m/s, which no one runs or swims. */
const OPEN_PACE_ZONE_MPS = 20

/** Which end of a pace zone, with bounds in m/s, is open, and the speed at its other end. */
export function openPaceZoneEnd(zone: { min?: unknown; max?: unknown } | null | undefined) {
  const min = Number(zone?.min || 0)
  const max = Number(zone?.max || 0)
  if (min <= 0 && max > 0 && max < OPEN_PACE_ZONE_MPS) return { side: 'slower', mps: max } as const
  if (min > 0 && max >= OPEN_PACE_ZONE_MPS) return { side: 'faster', mps: min } as const
  return null
}
