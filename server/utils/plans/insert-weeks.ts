const DAY_MS = 24 * 60 * 60 * 1000

export const addUtcDays = (day: Date, days: number) => new Date(day.getTime() + days * DAY_MS)

/** The later of two days at UTC midnight. The blocks of some plans start at a time of day. */
export const laterDay = (a: Date, b: Date) =>
  new Date(Math.floor(Math.max(a.getTime(), b.getTime()) / DAY_MS) * DAY_MS)

/** `day`, or the first one after it that is not before `floor`, on the same weekday. */
export function onWeekdayFrom(day: Date, floor: Date) {
  const weeks = Math.ceil((floor.getTime() - day.getTime()) / (7 * DAY_MS))
  return addUtcDays(day, Math.max(0, weeks) * 7)
}

type PlannedWeek = {
  id?: string
  weekNumber: number
  /** The stored dates; none for a new week. */
  dates?: { start: Date; end: Date }
  isNew: boolean
  hasCompletedWorkout?: boolean
}

type PlannedBlock<W extends PlannedWeek> = {
  order: number
  durationWeeks: number
  startDate?: Date
  weeks: W[]
}

export type WeekSlot = {
  start: Date
  end: Date
  /** How many days an existing week moves forward to make room for the new ones. */
  shiftDays: number
}

/**
 * The dates of the weeks of an active plan. Existing weeks keep theirs, except that those after a
 * new week make room for it, and those after a removed week move up into its place. A week that has
 * begun never moves, so new weeks come after it. No week moves up to before today, nor does a new
 * one start there.
 */
export function placePlanWeeks<W extends PlannedWeek, B extends PlannedBlock<W>>(
  planStart: Date,
  blocks: B[],
  today: Date,
  /** The dates of the stored weeks that the plan no longer has. */
  removed: Array<{ start: Date; end: Date }> = []
) {
  const weekSlots = new Map<W, WeekSlot>()
  const blockStarts = new Map<B, Date>()
  const hasBegun = ({ dates, hasCompletedWorkout }: W) =>
    Boolean(dates && (dates.start < today || (dates.start <= today && hasCompletedWorkout)))
  const later = (...days: Date[]) => new Date(Math.max(...days.map((day) => day.getTime())))

  const firstFreeDay = later(
    planStart,
    ...blocks.flatMap((block) =>
      block.weeks.filter(hasBegun).map((week) => addUtcDays(week.dates!.end, 1))
    )
  )
  let cursor = planStart
  let hasNewWeek = false
  // Weeks that are over free no days.
  const freed = removed.filter((week) => week.end >= today)
  const closeUp = (day: Date) => {
    const floor = later(cursor, firstFreeDay, today)
    let days = 7 * freed.filter((week) => week.start < day).length
    while (days > 0 && addUtcDays(day, -days) < floor) days -= 7
    return addUtcDays(day, -days)
  }

  for (const block of [...blocks].sort((a, b) => a.order - b.order)) {
    const weeks = [...block.weeks].sort((a, b) => a.weekNumber - b.weekNumber)
    let blockStart = block.startDate
      ? closeUp(block.startDate)
      : weeks.some((week) => week.isNew)
        ? later(cursor, firstFreeDay)
        : cursor

    const firstOwnStart = addUtcDays(blockStart, Math.max(0, (weeks[0]?.weekNumber ?? 1) - 1) * 7)

    weeks.forEach((week, index) => {
      const ownStart = addUtcDays(blockStart, Math.max(0, week.weekNumber - 1) * 7)
      let start = week.dates?.start ?? ownStart
      let shiftDays = 0
      if (week.isNew) {
        start = onWeekdayFrom(later(ownStart, cursor, firstFreeDay), today)
        hasNewWeek = true
      } else if (week.dates && !hasBegun(week)) {
        start = closeUp(start)
        // Whole weeks, so that every workout stays on its weekday.
        if (hasNewWeek) start = onWeekdayFrom(start, cursor)
        shiftDays = Math.round((start.getTime() - week.dates.start.getTime()) / DAY_MS)
        if (index === 0 && shiftDays) {
          blockStart = addUtcDays(block.startDate ?? blockStart, shiftDays)
        }
      }
      const end = week.dates ? addUtcDays(week.dates.end, shiftDays) : addUtcDays(start, 6)
      weekSlots.set(week, { start, end, shiftDays })
      cursor = later(cursor, addUtcDays(end, 1))
    })
    // A new first week that had to move forward takes the block along.
    if (weeks[0]?.isNew && weekSlots.get(weeks[0])!.start > firstOwnStart) {
      const starts = weeks.map((week) => weekSlots.get(week)!.start.getTime())
      blockStart = new Date(Math.min(...starts))
    }
    if (weeks.length === 0) {
      cursor = later(cursor, addUtcDays(blockStart, Math.max(0, block.durationWeeks) * 7))
    }
    blockStarts.set(block, blockStart)
  }

  return { weekSlots, blockStarts }
}
