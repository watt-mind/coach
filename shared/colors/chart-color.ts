import tokens from './tokens.json'

/**
 * The name of a data color. The API sends names, not values, because only the browser knows
 * whether the page is in light or dark mode.
 */
export type ChartColor = keyof typeof tokens.light.data

/** Z1 to Z7. */
export const zoneColorNames = tokens.zones as ChartColor[]
