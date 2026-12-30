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
 * edit of names moves nothing. A new block starts no earlier than `today`, on the weekday of the plan.
 */
export function planBlockStarts(
  planStart: string | Date,
  stored: StoredBlock[],
  blocks: Array<{ id?: string; durationWeeks: number }>,
  today: Date
): Date[] {
  const dated = stored
    .filter((block) => block.startDate)
    .sort((a, b) => new Date(a.startDate!).getTime() - new Date(b.startDate!).getTime())
  const offset = dated[0] ? calendarDaysBetween(planStart, dated[0].startDate!) : 0
  const freeDays = new Map(
    dated.slice(1).map((block, index) => {
      const previous = dated[index]!
      const end = addDays(new Date(previous.startDate!), previous.durationWeeks * 7)
      return [block.id, { days: calendarDaysBetween(end, block.startDate!), after: previous.id }]
    })
  )
  let cursor = addDays(new Date(planStart), offset)
  return blocks.map((block, index) => {
    const { days = 0, after } = freeDays.get(block.id!) ?? {}
    // Stored blocks that overlap stay so, but must not take the days of another block.
    const isOverlapKept = after === blocks[index - 1]?.id
    const isNew = !stored.some(({ id }) => id === block.id)
    const missedWeeks = isNew ? Math.ceil(calendarDaysBetween(cursor, today) / 7) : 0
    const start = addDays(
      cursor,
      isNew ? Math.max(0, missedWeeks) * 7 : days > 0 || isOverlapKept ? days : 0
    )
    cursor = addDays(start, block.durationWeeks * 7)
    return start
  })
}
