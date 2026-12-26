import { formatNumber } from './number-format'

/**
 * A value of `/api/activity/recent` for the reader. The API sends "7.9h" and "185W"; that is
 * "7,9 h" in German and "185 W" everywhere.
 */
export function activityDetailValue(label: string, value: string) {
  const [, number, unit = label === 'Calories' ? 'kcal' : ''] =
    /^(\d+(?:\.\d+)?)\s?(h|g|W|bpm|ms)?$/.exec(value) ?? []
  if (!number) return value
  return `${formatNumber(number, number.split('.')[1]?.length ?? 0)} ${unit}`.trim()
}
