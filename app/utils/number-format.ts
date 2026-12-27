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

/** An empty field is missing. Invalid input stays invalid so an edit cannot clear an old value. */
export function parseNumberInput(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : Number.NaN
  const text = String(value ?? '')
    .trim()
    .replace(/[０-９．，＋－]/g, (char) => char.normalize('NFKC'))
    .replaceAll('−', '-')
  if (!text) return null
  const thousands = /^[+-]?[1-9]\d{0,2}([.,])\d{3}(?:\1\d{3})*$/.exec(text)
  if (thousands && !formatNumber(1.5, 1).includes(thousands[1]!)) {
    return Number(text.replaceAll(thousands[1]!, ''))
  }
  const grouped = /^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/.test(text)
    ? '.'
    : /^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(text)
      ? ','
      : /^[+-]?\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(text)
        ? /\s/g
        : null
  const digits = grouped ? text.replaceAll(grouped, '') : text
  if (!/^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$/.test(digits)) return Number.NaN
  const number = Number(digits.replace(',', '.'))
  return Number.isFinite(number) ? number : Number.NaN
}
