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

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

/** Per weekday (0 = Sunday), a pattern for its name in any of those languages. */
const WEEKDAY_PATTERNS = Array.from({ length: 7 }, (_, weekday) => {
  // 2023-01-01 was a Sunday.
  const date = new Date(Date.UTC(2023, 0, 1 + weekday))
  const names = LOCALES.flatMap((locale) => {
    const format = (length: 'long' | 'short') =>
      plain(new Intl.DateTimeFormat(locale, { weekday: length, timeZone: 'UTC' }).format(date))
    const long = format('long')
    // Japanese and Chinese have no spaces between words. Russian changes the ending.
    if (locale === 'ja') return [long.replace(/日$/u, '')]
    if (locale === 'zh') return [long, format('short')]
    return [`(?<!\\p{L})${locale === 'ru' && /[ая]$/u.test(long) ? long.slice(0, -1) : long}`]
  })
  return new RegExp(names.join('|'), 'u')
})

/** Whether the athlete's words name this calendar day (YYYY-MM-DD), by date or weekday. */
export function namesDay(instructions: string | null | undefined, date: string): boolean {
  if (!instructions) return false
  const text = plain(instructions)
  return text.includes(date) || WEEKDAY_PATTERNS[new Date(date).getUTCDay()]!.test(text)
}
