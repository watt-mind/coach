import type { Prisma } from '@prisma/client'
import { getCalendarNoteDisplayEndDate } from '../calendar-notes'
import { formatDateUTC } from '../date'

const DAY_MS = 24 * 60 * 60 * 1000

/** A holiday, illness or injury from the athlete's calendar, with its first and last day. */
export interface Interruption {
  category: string
  title: string
  first: string
  last: string
}

/** Those that touch the calendar days from `from` to `to`, both UTC midnight. */
export async function loadInterruptions(
  client: Pick<Prisma.TransactionClient, 'calendarNote'>,
  userId: string,
  from: Date,
  to: Date
): Promise<Interruption[]> {
  const notes = await client.calendarNote.findMany({
    where: {
      userId,
      category: { in: ['HOLIDAY', 'SICK', 'INJURED'] },
      startDate: { lt: new Date(to.getTime() + DAY_MS) },
      OR: [{ startDate: { gte: from } }, { endDate: { gte: from } }]
    },
    orderBy: { startDate: 'asc' },
    select: {
      category: true,
      title: true,
      startDate: true,
      endDate: true,
      source: true,
      rawJson: true
    }
  })
  return notes.flatMap((note) => {
    const first = formatDateUTC(note.startDate)
    const last = formatDateUTC(getCalendarNoteDisplayEndDate(note) ?? note.startDate)
    if (last < formatDateUTC(from)) return []
    return [{ category: note.category, title: note.title, first, last }]
  })
}

/** Whether a calendar day (YYYY-MM-DD) is covered by illness or injury. A holiday is not. */
export function isIllOrInjured(date: string, interruptions: Interruption[]): boolean {
  return interruptions.some(
    ({ category, first, last }) => category !== 'HOLIDAY' && date >= first && date <= last
  )
}

export function describeInterruptions(interruptions: Interruption[]): string {
  return interruptions
    .map(({ category, title, first, last }) => {
      const days = first === last ? first : `${first} to ${last}`
      return `- ${category}, ${days}${title ? `: ${title}` : ''}`
    })
    .join('\n')
}

/** The languages of the app. */
const LOCALES = ['en', 'de', 'es', 'fr', 'hu', 'it', 'ja', 'nl', 'ru', 'zh']

export const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Without accents, as `plain` writes them. */
const WEEKEND =
  'weekend|week-end|wochenende|(?<!\\p{L})(fin(es)? de semana|finde(?!\\p{L}))|hetveg|fine settimana|выходны[ехм]|週末|周末'

/** Per weekday (0 = Sunday), a pattern for its name in any of those languages. */
const WEEKDAY_PATTERNS = Array.from({ length: 7 }, (_, weekday) => {
  // 2023-01-01 was a Sunday.
  const date = new Date(Date.UTC(2023, 0, 1 + weekday))
  const names = LOCALES.flatMap((locale) => {
    const format = (length: 'long' | 'short') =>
      plain(new Intl.DateTimeFormat(locale, { weekday: length, timeZone: 'UTC' }).format(date))
    const long = format('long')
    // Japanese and Chinese have no spaces between words.
    if (locale === 'ja') return [long.replace(/日$/u, '')]
    // 每周三次 is "three times a week".
    if (locale === 'zh') return [`(${long}|${format('short')})(?![次天个小])`]
    // Russian changes the ending; "средний" is no Wednesday.
    if (locale === 'ru' && /[ая]$/u.test(long)) return [`(?<!\\p{L})${long.slice(0, -1)}[аыеу]`]
    return [`(?<!\\p{L})${long}`]
  })
  if (weekday === 0 || weekday === 6) names.push(WEEKEND)
  return new RegExp(names.join('|'), 'u')
})

/** Words that speak against a day, in the same languages and also without accents. */
const NEGATION_WORDS = [
  "not|no|never|without|except|unless|cannot|cant|dont|wont|\\p{L}+n['’]t|avoid|skip|off(?!-)|rest(?! of)|unavailable|busy",
  'nicht|kein\\p{L}*|nie|niemals|ohne|ausser|außer|ruhetag\\p{L}*',
  'nunca|sin|excepto|menos|salvo|tampoco|descans\\p{L}*',
  'ne|pas|jamais|sans|sauf|aucun\\p{L}*|repos',
  'nem|nincs\\p{L}*|soha|sem|kiveve|nelkul|pihen\\p{L}*',
  'non|senza|tranne|eccetto|riposo',
  'niet|geen|nooit|zonder|behalve|rustdag\\p{L}*',
  'не|нет|нельзя|без|кроме|никогда|отдых\\p{L}*|выходнои'
]
export const NEGATION = new RegExp(
  `(?<!\\p{L})(${NEGATION_WORDS.join('|')})(?!\\p{L})|ない|なし|ません|以外|除|休|不|没|沒|无|無|别|勿`,
  'u'
)

/**
 * Whether the athlete's words ask for training on this calendar day (YYYY-MM-DD), by date, weekday
 * or weekend. Of several texts, the first that names the day decides. A sentence with a negation
 * never opens a day: what the negation belongs to is not clear without grammar.
 */
export function namesDay(
  instructions: string | null | undefined | (string | null | undefined)[],
  date: string
): boolean {
  const weekday = WEEKDAY_PATTERNS[new Date(date).getUTCDay()]!
  for (const text of [instructions].flat()) {
    const naming = plain(text ?? '')
      .split(/[.!?;](?=\s|$)|[。！？；\n]/u)
      .filter((sentence) => sentence.includes(date) || weekday.test(sentence))
    if (naming.length > 0) return !naming.some((sentence) => NEGATION.test(sentence))
  }
  return false
}

const word = (words: string) => `(?<!\\p{L})(${words})(?!\\p{L})`

const WEEK =
  'weeks?(?!-?end)|\\p{L}*wochen?(?!\\p{L}*ende)|semanas?|semaines?|het(e[nt]|et)?|settiman[ae]|weken|недел\\p{L}*'
/** Words for a time without training, when they go with a week. */
const OFF_WORDS =
  'off(?! work)|rest(?!-?\\s?(days?|of|between))|(trainings?)?(pause|frei)\\p{L}*|ruhe(?!tag)\\p{L}*|descans\\p{L}*|libre|repos|pihen(?!onap)\\p{L}*|szabad|riposo|vrij|rust|отдых\\p{L}*'
/** Words for no training at all. */
const NO_TRAINING =
  "rustwe(ek|ken)|pihenohet\\p{L}*|no (training|workouts?|sessions?)|(not|cannot|cant|can't|wont|won't) (be able to )?(train|work ?out)|kein(e|en)? (training|einheiten)|nicht trainieren|(no|sin) (entrenar|entrenamientos?|entreno)|no (puedo|podre) entrenar|(pas|sans|aucun) (d'|de |d’)?entrainements?|(nem|nincs) (edzes|edzek|tudok edzeni)|(nessun|niente|senza) allenament[oi]|non (posso|potro) allenarmi|geen training(en)?|niet trainen|без тренировок|не (буду|могу) тренироваться"
/** Words that limit such a sentence to a part of the day or the load. */
const PARTLY =
  'more|longer|over|after|before|until|between|hard|intense|evenings?|mornings?|mehr|langer|abends|morgens|mas|plus|tobb\\p{L}*|piu|meer|больше|дольше'

const REST_WEEK = new RegExp(
  `(?=.*${word(WEEK)})(?=.*${word(OFF_WORDS)})|(?=.*[週周])(?=.*休)`,
  'u'
)
const NO_TRAINING_AT_ALL = new RegExp(
  `${word(NO_TRAINING)}|不训练|不能训练|(トレーニング|練習)(なし|しない|できない)`,
  'u'
)
const ONLY_PARTLY = new RegExp(word(PARTLY), 'u')
const WEEK_NUMBERS = new RegExp(`${word(WEEK)}\\s*(?<numbers>\\d+(\\D{1,5}\\d+)*)`, 'u')

/**
 * Whether the athlete's words ask for a week without any training. Rest on a weekday is no such
 * week. Where they number the weeks, one of `weekNumbers` has to be among them. When in doubt the
 * answer is no: the week then keeps what is planned.
 */
export function asksForRestWeek(
  instructions: string | null | undefined,
  weekNumbers: number[] = []
): boolean {
  return plain(instructions ?? '')
    .split(/[.!?;](?=\s|$)|[。！？；\n]/u)
    .some((sentence) => {
      if (!REST_WEEK.test(sentence) && !NO_TRAINING_AT_ALL.test(sentence)) return false
      if (ONLY_PARTLY.test(sentence) || WEEKDAY_PATTERNS.some((day) => day.test(sentence))) {
        return false
      }
      const numbers = WEEK_NUMBERS.exec(sentence)?.groups?.numbers?.match(/\d+/g)?.map(Number)
      if (!numbers || weekNumbers.length === 0) return true
      return weekNumbers.some((n) => n >= Math.min(...numbers) && n <= Math.max(...numbers))
    })
}

/** Whether the athlete's words may be about rest, so that rest days can be what they asked for. */
export const mentionsRest = (instructions: string | null | undefined) =>
  NEGATION.test(plain(instructions ?? '')) || asksForRestWeek(instructions)
