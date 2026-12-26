import { currentDateLocale } from './date-locale'

/**
 * A number the way the current interface language writes it: 7.8 in English, 7,8 in German.
 * For text only. Numbers for charts, styles, inputs and requests stay plain numbers.
 */
export const formatNumber = (
  value: number | string | null | undefined,
  digits = 0,
  { trimZeros = false } = {}
): string => {
  const number = Number(value ?? Number.NaN)
  if (!Number.isFinite(number)) return '–'
  return new Intl.NumberFormat(currentDateLocale().code, {
    minimumFractionDigits: trimZeros ? 0 : digits,
    maximumFractionDigits: digits,
    // No minus before a value that rounds to zero.
    signDisplay: 'negative'
  }).format(number)
}

/** Hours of training, with decimals while they are few: 20 minutes are not 0 hours. */
export const formatVolumeHours = (hours: number): string =>
  formatNumber(hours, hours < 1 ? 2 : hours < 10 ? 1 : 0, { trimZeros: true })
