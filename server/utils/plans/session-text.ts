/**
 * Session texts state amounts ("20 km easy", "3x20 min") in the athlete's language. Once a session
 * gets another duration they contradict it, so they are taken out instead of being recalculated.
 */

/** Numbers that say how hard a session is, which a new duration does not change. */
const INTENSITY_SOURCE = [
  String.raw`(?<![\p{L}\d])(?:z|rpe|zone|zona|zóna|зона|зоне|ゾーン)\s*\d+(?:[.,]\d+)?(?:\s*(?:[-–/]|to)\s*z?\d+(?:[.,]\d+)?)?(?![\p{L}\d])`,
  String.raw`\d+(?:[.,]\d+)?(?:\s*%?\s*[-–]\s*\d+(?:[.,]\d+)?)?\s*(?:%|(?:watts?|w|bpm|rpm|spm)(?![\p{L}\d]))`,
  String.raw`(?<![\p{L}\d])vo2`
].join('|')
const INTENSITY = new RegExp(INTENSITY_SOURCE, 'giu')

const UNIT = String.raw`(?:kilomet(?:er|re)s?|kms?|met(?:er|re)s?|miles?|mi|yards?|yds?|yd|minut\p{L}*|mins?|m|hours?|hrs?|h|stunden?|std|heures?|horas?|ore|ora|uur|uren|óra|perc|sec(?:onds?)?|s|k|км|м|мин\p{L}*|час\p{L}*|キロ|公里|分钟|分間|分|小时|時間)(?![\p{L}])|['′″"]`
const NUMBER = String.raw`\d+(?:[.,:]\d+)?`
const INTENSITY_OR_AMOUNT = new RegExp(
  String.raw`(${INTENSITY_SOURCE})|(?:[([]\s*)?(?:\d+\s*[x×*]\s*)?${NUMBER}(?:\s*[-–]\s*${NUMBER})?(?:\s*-?\s*(?:${UNIT}))?\s*[)\]]?`,
  'giu'
)

const statesAmount = (text: string) => /\d/.test(text.replace(INTENSITY, ''))

/** Drops the sentences that state an amount, and headings left without their content. */
export function withoutAmounts(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const kept = line
        .split(/(?<=[.!?;])\s+|(?<=[。！？])/u)
        .filter((sentence) => !statesAmount(sentence))
      return { text: kept.join(' ').trimEnd(), isEmptied: kept.length === 0 }
    })
    .reduceRight<{ text: string; isEmptied: boolean }[]>((lines, line) => {
      const isHeadingOfNothing = line.text.endsWith(':') && lines[0]?.isEmptied
      return [isHeadingOfNothing ? { text: '', isEmptied: true } : line, ...lines]
    }, [])
    .filter((line) => !line.isEmptied)
    .map((line) => line.text)
    .join('\n')
    .trim()
}

/** The title without its amounts, or `fallback` when nothing clear is left. */
export function titleWithoutAmounts(title: string, fallback: string): string {
  if (!statesAmount(title)) return title
  const left = title
    .replace(INTENSITY_OR_AMOUNT, (_match, intensity?: string) => intensity ?? ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–—:,/|+@]+|[\s\-–—:,/|+@]+$/g, '')
  return /\p{L}{2}/u.test(left) && !statesAmount(left) ? left : fallback
}
