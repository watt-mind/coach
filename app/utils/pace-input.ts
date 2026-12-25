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
