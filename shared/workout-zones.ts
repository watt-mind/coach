type ZoneSet = { threshold?: unknown; zones?: unknown }

/** The first threshold that has zones, with these zones; else the first zones there are. */
function pickZoneSet(sets: (ZoneSet | false)[]): { threshold: number; zones: any[] } {
  const known = sets.flatMap((set) =>
    set && Array.isArray(set.zones) && set.zones.length
      ? [{ threshold: Number(set.threshold) || 0, zones: set.zones as any[] }]
      : []
  )
  return known.find((set) => set.threshold > 0) || known[0] || { threshold: 0, zones: [] }
}

const KEYS = {
  power: { threshold: 'ftp', zones: 'powerZones', captured: 'thresholdWatts' },
  heartRate: { threshold: 'lthr', zones: 'hrZones', captured: 'thresholdBpm' }
} as const

/**
 * The zones of a planned workout in watts or bpm, and the threshold they fit: zones only fit the one
 * they were captured with. A workout whose thresholds were captured by its generation keeps both.
 * Others follow the current settings until they are done.
 */
export function pickWorkoutZones(
  metric: keyof typeof KEYS,
  sources: { workout?: any; generation?: any; zoneProfile?: any; settings?: any }
) {
  const { workout, generation, settings } = sources
  const keys = KEYS[metric]
  const captured = sources.zoneProfile?.[metric]
  const isDone =
    workout?.completed === true ||
    workout?.completionStatus === 'COMPLETED' ||
    workout?.status === 'completed_plan'
  return pickZoneSet([
    {
      threshold: generation?.thresholds?.[keys.threshold] || generation?.[keys.threshold],
      zones: generation?.zones?.[metric] || generation?.[keys.zones]
    },
    isDone && { threshold: captured?.[keys.captured], zones: captured?.ranges },
    { threshold: settings?.[keys.threshold], zones: settings?.[keys.zones] },
    { threshold: 0, zones: captured?.ranges }
  ])
}
