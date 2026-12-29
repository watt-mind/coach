import { shiftDay, calendarWeekOf, type WeekDays } from '../plans/start-week-generation'

const NUMBER_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight']
const COUNT = `(\\d{1,2}|${NUMBER_WORDS.join('|')}|couple of|a couple of)`

function readCount(text: string) {
  if (text.endsWith('couple of')) return 2
  const count = NUMBER_WORDS.indexOf(text) + 1 || Number(text)
  return count >= 1 && count <= 12 ? count : null
}

/**
 * The first and last day of a phrase such as "next week" or "this weekend", counted from `today`.
 * Weeks run from Monday to Sunday. Null for a phrase that names no week or weekend.
 */
export function resolveWeekReference(reference: string, today: string): WeekDays | null {
  const phrase = reference
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^(?:for |during |over |in (?=the ))?(?:the )?/, '')
  const thisWeek = calendarWeekOf(today)
  const weeksFrom = (first: number, count = 1): WeekDays => {
    const start = shiftDay(thisWeek.start, first * 7)
    return { start, end: shiftDay(start, count * 7 - 1) }
  }

  if (/^(?:this|current) week$/.test(phrase)) return thisWeek
  if (/^(?:rest|remainder) of (?:the|this|the current) week$/.test(phrase)) {
    return { start: today, end: thisWeek.end }
  }
  if (/^(?:next|coming|following|upcoming) week$/.test(phrase)) return weeksFrom(1)
  if (/^(?:last|previous|past) week$/.test(phrase)) return weeksFrom(-1)
  if (/^week after next(?: week)?$/.test(phrase)) return weeksFrom(2)

  const several = new RegExp(`^(?:next|coming|following|upcoming) ${COUNT} weeks?$`).exec(phrase)
  if (several) {
    const count = readCount(several[1]!)
    return count ? weeksFrom(1, count) : null
  }
  const ahead = new RegExp(`^(?:in ${COUNT} weeks?|${COUNT} weeks? from now)$`).exec(phrase)
  if (ahead) {
    const count = readCount((ahead[1] ?? ahead[2])!)
    return count ? weeksFrom(count) : null
  }

  const weekend = /^(?:(this|coming|upcoming|next|last|past|previous) )?weekend$/.exec(phrase)
  if (weekend) {
    const which = weekend[1] ?? 'this'
    // On a Sunday the weekend to come is not the one that ends today.
    const isNext = which === 'next' || (/coming/.test(which) && today === thisWeek.end)
    const { start } = weeksFrom(isNext ? 1 : /last|past|previous/.test(which) ? -1 : 0)
    return { start: shiftDay(start, 5), end: shiftDay(start, 6) }
  }
  return null
}
