import { BODY_RANGES } from './body-ranges'

/**
 * What a sport profile can hold: watts, joules, percent, bpm and minutes. Wide enough for a child
 * and for a world-class sprinter; values outside give zones that make no sense.
 */
export const SPORT_SETTING_RANGES = {
  ftp: { min: 20, max: 700, unit: 'W' },
  eFtp: { min: 20, max: 700, unit: 'W' },
  indoorFtp: { min: 20, max: 700, unit: 'W' },
  wPrime: { min: 500, max: 100_000, unit: 'J' },
  pMax: { min: 50, max: 3500, unit: 'W' },
  powerSpikeThreshold: { min: 1, max: 1000, unit: '%' },
  lthr: { min: 50, max: 230, unit: 'bpm' },
  maxHr: { min: 60, max: 250, unit: 'bpm' },
  restingHr: { ...BODY_RANGES.restingHr, unit: 'bpm' },
  warmupTime: { min: 0, max: 600, unit: 'min' },
  cooldownTime: { min: 0, max: 600, unit: 'min' }
} as const

export type SportSettingField = keyof typeof SPORT_SETTING_RANGES

/**
 * The fields that cannot be right. Values equal to the stored ones are left alone, so that an old
 * odd value does not stop the athlete from saving the rest.
 */
export function impossibleSportSettings(
  entry: Record<string, any>,
  stored?: Record<string, any> | null
): SportSettingField[] {
  return (Object.keys(SPORT_SETTING_RANGES) as SportSettingField[]).filter((field) => {
    const value = entry[field]
    if (typeof value !== 'number' || value === stored?.[field]) return false
    const { min, max } = SPORT_SETTING_RANGES[field]
    return !(value >= min && value <= max)
  })
}

/** Whether an entry leaves the threshold heart rate above the maximum. Stored values may be so. */
export function isLthrAboveMaxHr(
  entry: Record<string, any>,
  stored?: Record<string, any> | null
): boolean {
  const isChanged = (['lthr', 'maxHr'] as const).some(
    (field) => entry[field] !== undefined && entry[field] !== stored?.[field]
  )
  const valueOf = (field: string) => (entry[field] === undefined ? stored?.[field] : entry[field])
  const [lthr, maxHr] = [valueOf('lthr'), valueOf('maxHr')]
  return isChanged && typeof lthr === 'number' && typeof maxHr === 'number' && lthr > maxHr
}

/**
 * Whether zones cannot be used to classify effort: each needs both limits, the lower one not above
 * the upper one, and starts where the one before ends or higher. Zones at the end that lie inside the
 * others, like sweet spot, are extra bands on top of them.
 */
export function areImpossibleZones(zones: unknown): boolean {
  if (!Array.isArray(zones)) return true
  let top = 0
  let hasExtraBand = false
  return zones.some((zone) => {
    const min = zone?.min
    const max = zone?.max
    if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || min > max) return true
    // Paces are typed in whole seconds, so the same one can be stored as a slightly other speed
    const startsLower = min < top * 0.99
    if (hasExtraBand || startsLower) {
      hasExtraBand = true
      return !(min > 0 && min < max && max < top)
    }
    top = Math.max(top, max)
    return false
  })
}
