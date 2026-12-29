import { calendarDaysBetween } from './event-dates'

type StoredBlock = { id: string; startDate?: string | Date | null; durationWeeks: number }

const addDays = (day: Date, days: number) => {
  const result = new Date(day)
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

/**
 * The first day of each block after an edit of the plan's timeline. Blocks follow each other from
 * the start of the plan; free days that the stored plan has before a block stay there, so that an
 * edit of names moves nothing.
 */
export function planBlockStarts(
  planStart: string | Date,
  stored: StoredBlock[],
  blocks: Array<{ id?: string; durationWeeks: number }>
): Date[] {
  const dated = stored
    .filter((block) => block.startDate)
    .sort((a, b) => new Date(a.startDate!).getTime() - new Date(b.startDate!).getTime())
  const offset = dated[0] ? calendarDaysBetween(planStart, dated[0].startDate!) : 0
  const freeDays = new Map(
    dated.slice(1).map((block, index) => {
      const previous = dated[index]!
      const end = addDays(new Date(previous.startDate!), previous.durationWeeks * 7)
      return [block.id, calendarDaysBetween(end, block.startDate!)]
    })
  )
  let cursor = addDays(new Date(planStart), offset)
  return blocks.map((block) => {
    const start = addDays(cursor, freeDays.get(block.id!) ?? 0)
    cursor = addDays(start, block.durationWeeks * 7)
    return start
  })
}
