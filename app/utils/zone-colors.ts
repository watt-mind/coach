import tokens from '~~/shared/colors/tokens.json'
import { chartColors, extraZoneColor, type ChartColor } from '~/utils/chart-colors'

type ZoneColors = readonly [string, string, string, string, string, string, string, string]

/** Z1 to Z8. Like `chartColors` they follow light and dark mode, so read them where they are used. */
export const ZONE_COLORS = Object.defineProperties(
  [],
  Object.fromEntries(
    [...(tokens.zones as ChartColor[]), null].map((name, index) => [
      index,
      { enumerable: true, get: () => (name ? chartColors[name] : extraZoneColor()) }
    ])
  )
) as unknown as ZoneColors

/** For an intensity that belongs to no zone. */
export const fallbackZoneColor = () => chartColors.gray

/**
 * Get the color for a specific zone index (0-based)
 * @param index Zone index (0 = Z1, 1 = Z2, etc.)
 */
export function getZoneColor(index: number): string {
  return ZONE_COLORS[index] || fallbackZoneColor()
}

/**
 * Get the color for a specific zone name (e.g. "Z1", "Z2")
 * @param name Zone name (case insensitive)
 */
export function getZoneColorByName(name: string): string {
  if (!name) return fallbackZoneColor()

  const upper = name.toUpperCase()
  if (upper.includes('Z1')) return ZONE_COLORS[0] || fallbackZoneColor()
  if (upper.includes('Z2')) return ZONE_COLORS[1] || fallbackZoneColor()
  if (upper.includes('Z3')) return ZONE_COLORS[2] || fallbackZoneColor()
  if (upper.includes('Z4')) return ZONE_COLORS[3] || fallbackZoneColor()
  if (upper.includes('Z5')) return ZONE_COLORS[4] || fallbackZoneColor()
  if (upper.includes('Z6')) return ZONE_COLORS[5] || fallbackZoneColor()
  if (upper.includes('Z7')) return ZONE_COLORS[6] || fallbackZoneColor()
  if (upper.includes('Z8')) return ZONE_COLORS[7] || fallbackZoneColor()

  // Fallback for "Warmup", "Active", etc.
  if (upper.includes('WARM')) return ZONE_COLORS[0] || fallbackZoneColor() // Green
  if (upper.includes('REST') || upper.includes('RECOV'))
    return ZONE_COLORS[0] || fallbackZoneColor() // Green
  if (upper.includes('ACTIVE')) return ZONE_COLORS[2] || fallbackZoneColor() // Amber
  if (upper.includes('COOL')) return ZONE_COLORS[1] || fallbackZoneColor() // Blue

  return fallbackZoneColor()
}
