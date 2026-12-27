type Zone = { min?: number; max?: number }

/** The zones that a zone target spans, from the start of the lowest to the end of the highest. */
export function zoneTargetBounds(target: any, zones: Zone[] | null | undefined) {
  if (!Array.isArray(zones) || zones.length === 0) return null
  const from = Number(target?.range ? target.range.start : target?.value)
  const to = Number(target?.range ? target.range.end : target?.value)
  if (!Number.isFinite(from) || !Number.isFinite(to)) return null
  const lowZone = zones[Math.round(Math.min(from, to)) - 1]
  const highZone = zones[Math.round(Math.max(from, to)) - 1]
  const low = Number(lowZone?.min)
  const high = Number(highZone?.max)
  if (!lowZone || !highZone || !Number.isFinite(low) || !(high > 0)) return null
  return { low, high, highZone, from, to }
}

/** Watts of a power zone target. */
export function powerZoneTargetWatts(target: any, zones: Zone[] | null | undefined) {
  const bounds = zoneTargetBounds(target, zones)
  if (!bounds) return null
  const { low, high, highZone } = bounds
  // The last zone has no real end, only a placeholder like 2000 W
  const lastZoneLimit =
    highZone === zones![zones!.length - 1] && Number(highZone.min) > 0
      ? Number(highZone.min) * 1.5
      : Infinity
  return { ...bounds, high: high > lastZoneLimit ? Math.round(lastZoneLimit * 0.8) : high }
}
