/**
 * Weeks and blocks of older plans start at the time of day the plan was made at, so they are
 * compared by their calendar days. `today` is the athlete's day at UTC midnight.
 */
const dayKey = (date: string | Date) => {
  const day = new Date(date)
  return Number.isNaN(day.getTime()) ? '' : day.toISOString().slice(0, 10)
}

const covers = (first: string, last: string, today: Date) =>
  first <= dayKey(today) && dayKey(today) <= last

const blockLastDay = (block: any) => {
  const last = new Date(block.startDate)
  last.setUTCDate(last.getUTCDate() + block.durationWeeks * 7 - 1)
  return dayKey(last)
}

export const isBlockOver = (block: any, today: Date) => blockLastDay(block) < dayKey(today)

export function findBlockOfDay(blocks: any[], today: Date) {
  return blocks.find((block) => covers(dayKey(block.startDate), blockLastDay(block), today))
}

export function findWeekOfDay(weeks: any[], today: Date) {
  return weeks.find((week) => covers(dayKey(week.startDate), dayKey(week.endDate), today))
}

export const isWeekOver = (week: any, today: Date) => dayKey(week.endDate) < dayKey(today)
