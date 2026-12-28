/**
 * Session texts state amounts ("20 km easy", "3x20 min") in the athlete's language. Once a session
 * gets another duration they contradict it, so they are taken out instead of being recalculated.
 */

/** Letters of scripts with spaces between words. In "20kmラン" the unit ends before the next script. */
const LETTER = String.raw`[\p{sc=Latn}\p{sc=Cyrl}]`
const START = String.raw`(?<!${LETTER}|\d)`
const END = String.raw`(?!${LETTER}|\d)`
const DECIMAL = String.raw`\d+(?:[.,]\d+)?`
const CLOCK = String.raw`\d{1,2}:\d{2}`

/** Numbers that a new duration does not change: how hard a session is, or a part of a name. */
const FIXED = [
  String.raw`${START}(?:z|rpe|zone[ns]?|zonas?|zonen|zóna|зон${LETTER}*|ゾーン)\s*${DECIMAL}(?:\s*(?:[-–/]|to)\s*z?${DECIMAL}){0,2}${END}`,
  String.raw`\d+(?:\s*[-–]\s*\d+)?(?:\s*区|(?:\.|-[aeo]s)\s*zón${LETTER}*)`,
  String.raw`${CLOCK}(?:\s*[-–]\s*${CLOCK})?\s*(?:min\s*)?/\s*(?:km|mi|mile|км|100\s*(?:m|yd|м))${END}`,
  String.raw`${DECIMAL}(?:\s*%?\s*[-–]\s*${DECIMAL})?\s*(?:%|(?:w/kg|watts?|w|bpm|rpm|spm|km/h|kph|mph|км/ч)${END})`,
  String.raw`${START}vo2`,
  String.raw`${START}(?:week|woche|semaine|semana|settimana|hét|неделя)\s*\d+${END}|第\s*\d+\s*[週周]`,
  String.raw`${START}(?!x\d)${LETTER}{1,3}\d+(?!${LETTER}|\d|[.,:]\d)`
].join('|')
const FIXED_NUMBERS = new RegExp(FIXED, 'giu')

const UNIT = [
  String.raw`(?:h\s?\d{2}(?:\s*min)?|kilom${LETTER}*|kms?|m[eéè]t(?:er|re|ro|ri)${LETTER}*|miles?|mi|yards?|yds?|min(?:[uúü]${LETTER}*|s)?|m|hours?|hrs?|h|st[uü]nd${LETTER}*|std|heures?|horas?|or[ae]|uur|uren|ór[aá]${LETTER}*|perc${LETTER}*|se[ck]${LETTER}*|s|k|км|километр${LETTER}*|метр${LETTER}*|мин${LETTER}*|м|час${LETTER}*|ч)(?:-(?:es|os|as|en|on))?${END}`,
  String.raw`(?:キロ(?:メートル)?|メートル|公里|千米|米|分钟|分間|分|小时|時間|秒)[の的]?`,
  `['′″"]`
].join('|')
const NUMBER = String.raw`\d+(?:[.,:]\d+)?`
const TIMES = String.raw`\d+\s*[x×*]`
/** Words that lead to an amount and mean nothing without it: "Ride of 90 min". */
const LEAD = String.raw`${START}(?:with|for|of|over|mit|für|über|von|à|de|con|por|di|da|per|met|voor|van)\s+(?!${FIXED})`
const FIXED_OR_AMOUNT = new RegExp(
  [
    `(${FIXED})`,
    String.raw`${TIMES}(?:(?=\s*(?:${FIXED}))|(?!\s*\d|${LETTER}))`,
    String.raw`(?:${LEAD})?(?:${TIMES}\s*)*${NUMBER}(?:\s*[-–/]\s*${NUMBER})*(?:\s*-?\s*(?:${UNIT}))?`
  ].join('|'),
  'giu'
)

const statesAmount = (text: string) => /\p{Nd}/u.test(text.replace(FIXED_NUMBERS, ''))

/** Not after an abbreviation: "ca. 2 Stunden", "20 min. easy". */
const SENTENCE_END = new RegExp(
  String.raw`(?<=[.!?])(?!(?<=${START}(?:[Cc]a|cca|circa|approx|aprox|env|max|min|kb|bijv|bv|[Zz]\.\s?B)\.)\s+\d)\s+(?!\p{Ll})|(?<=;)\s+|(?<=[。！？])`,
  'u'
)

/** Drops the sentences that state an amount, and headings left without their content. */
export function withoutAmounts(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const kept = line.split(SENTENCE_END).filter((sentence) => !statesAmount(sentence))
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
    .replace(/[([（][^()[\]（）]*[)\]）]/gu, (group) => (statesAmount(group) ? ' ' : group))
    .replace(FIXED_OR_AMOUNT, (_match, fixed?: string) => fixed ?? ' ')
    .replace(/([-–—:,/|+])(?:\s+[-–—:,/|+])+(?=\s)/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/ (?=[:,])/g, '')
    .replace(/^[\s\-–—:,/|+@・×]+|[\s\-–—:,/|+@・×]+$/g, '')
  return /\p{L}{2}/u.test(left) && !statesAmount(left) ? left : fallback
}
