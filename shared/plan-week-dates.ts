import { calendarDaysBetween } from './event-dates'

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
  /** How many days an existing week moves: forward for new weeks, back for removed ones. */
  shiftDays: number
}

/**
 * The dates of the weeks of an active plan. Existing weeks keep theirs, except that those after a
 * new week make room for it, and those after a removed week move up into its place. A week that has
 * begun never moves, so new weeks come after it. No week moves up to before today, nor does a new
 * one start there.
 *
 * With `movesAll`, for the timeline that edits whole blocks, the order of the blocks counts more
 * than the calendar: weeks that have begun move too, a longer block moves all later weeks, also
 * when there are free days behind it, and only new blocks are kept out of the past.
 */
export function placePlanWeeks<W extends PlannedWeek, B extends PlannedBlock<W>>(
  planStart: Date,
  blocks: B[],
  today: Date,
  /** The dates of the stored weeks that the plan no longer has. */
  removed: Array<{ start: Date; end: Date }> = [],
  { movesAll = false } = {}
) {
  const weekSlots = new Map<W, WeekSlot>()
  const blockStarts = new Map<B, Date>()
  const hasBegun = ({ dates, hasCompletedWorkout }: W) =>
    !movesAll &&
    Boolean(dates && (dates.start < today || (dates.start <= today && hasCompletedWorkout)))
  const later = (...days: Date[]) => new Date(Math.max(...days.map((day) => day.getTime())))

  const firstFreeDay = later(
    planStart,
    ...blocks.flatMap((block) =>
      block.weeks.filter(hasBegun).map((week) => addUtcDays(week.dates!.end, 1))
    )
  )
  let cursor = planStart
  let newWeeks = 0
  // Weeks that are over free no days.
  const freed = removed.filter((week) => movesAll || week.end >= today)
  const freedBefore = (day: Date) => freed.filter((week) => week.start < day).length
  const closeUp = (day: Date) => {
    if (movesAll) return addUtcDays(day, 7 * (newWeeks - freedBefore(day)))
    const floor = later(cursor, firstFreeDay, today)
    let days = 7 * freedBefore(day)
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
        start = later(ownStart, cursor, firstFreeDay)
        if (!movesAll || !block.startDate) start = onWeekdayFrom(start, today)
        newWeeks++
      } else if (week.dates && !hasBegun(week)) {
        start = closeUp(start)
        // Whole weeks, so that every workout stays on its weekday.
        if (newWeeks || (movesAll && freedBefore(week.dates.start))) {
          start = onWeekdayFrom(start, cursor)
        }
        shiftDays = Math.round((start.getTime() - week.dates.start.getTime()) / DAY_MS)
        if (index === 0 && (shiftDays || movesAll)) {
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

type StoredWeek = {
  id?: string
  weekNumber: number
  startDate?: Date | string | null
  endDate?: Date | string | null
}

type StoredBlock = {
  id: string
  order?: number
  startDate?: Date | string | null
  durationWeeks: number
  weeks?: StoredWeek[]
}

type TimelineBlock = PlannedBlock<PlannedWeek>

const utcDay = (day: Date | string) => new Date(new Date(day).toISOString().slice(0, 10))

/** The stored weeks of a block. One without any has them back to back. */
function storedWeeksOf(block: StoredBlock) {
  const start = utcDay(block.startDate!)
  const rows = (block.weeks ?? []).flatMap(({ id, weekNumber, startDate, endDate }) => {
    if (!startDate) return []
    const first = utcDay(startDate)
    return { id, weekNumber, dates: { start: first, end: lastDay(first, endDate) } }
  })
  const weeks = rows.length
    ? rows
    : Array.from({ length: block.durationWeeks }, (_, index) => {
        const first = addUtcDays(start, index * 7)
        return { weekNumber: index + 1, dates: { start: first, end: lastDay(first) } }
      })
  return { id: block.id, start, weeks: weeks.map((week) => ({ ...week, isNew: false })) }
}

const lastDay = (start: Date, end?: Date | string | null) =>
  end ? utcDay(end) : addUtcDays(start, 6)

/**
 * The dates of the blocks and weeks of an active plan after an edit of its timeline, in the order
 * of `blocks`. Every stored date stays unless a block before it was added, removed, moved or got
 * another length, so that an edit of names moves nothing.
 */
export function placeTimeline(
  planStart: Date | string,
  storedBlocks: StoredBlock[],
  blocks: Array<{ id?: string; durationWeeks: number }>,
  today: Date
) {
  const stored = storedBlocks
    .filter((block) => block.startDate)
    .sort(
      (a, b) => (a.order ?? 0) - (b.order ?? 0) || calendarDaysBetween(b.startDate!, a.startDate!)
    )
    .map(storedWeeksOf)
  const storedOf = (id?: string) => stored.find((block) => block.id === id)
  const kept = blocks.flatMap(({ id }) => storedOf(id) ?? [])
  const isReordered = kept.some(
    (block, index) => index > 0 && stored.indexOf(block) < stored.indexOf(kept[index - 1]!)
  )
  const planDay = stored.length
    ? new Date(Math.min(...stored.map(({ start }) => start.getTime())))
    : utcDay(planStart)

  const planned = blocks.map(({ id, durationWeeks }, order): TimelineBlock => {
    const block = storedOf(id)
    const count = block?.weeks.length ?? 0
    return {
      order,
      durationWeeks,
      startDate: block?.start,
      weeks: [
        ...(block?.weeks ?? []).filter((week) => week.weekNumber <= durationWeeks),
        ...Array.from({ length: Math.max(0, durationWeeks - count) }, (_, index) => ({
          weekNumber: count + index + 1,
          isNew: true
        }))
      ]
    }
  })
  const keptWeeks = new Set<PlannedWeek>(planned.flatMap((block) => block.weeks))
  const removed = stored.flatMap(({ weeks }) =>
    weeks.flatMap((week) => (keptWeeks.has(week) ? [] : week.dates))
  )
  const placed = isReordered ? restack(planDay, stored, planned, blocks) : planned
  const { weekSlots, blockStarts } = placePlanWeeks(
    planDay,
    placed,
    today,
    isReordered ? [] : removed,
    { movesAll: true }
  )
  const placedBlocks = placed.map((block, blockIndex) => ({
    start: blockStarts.get(block)!,
    weeks: block.weeks
      .map((week, weekIndex) => {
        const { start, end } = weekSlots.get(week)!
        const { id, weekNumber, dates } = planned[blockIndex]!.weeks[weekIndex]!
        const shiftDays = dates ? calendarDaysBetween(dates.start, start) : 0
        return { id, weekNumber, isNew: !dates, start, end, shiftDays }
      })
      .sort((a, b) => a.weekNumber - b.weekNumber)
  }))
  const dayAfter = (ends: Date[]) =>
    ends.length ? addUtcDays(new Date(Math.max(...ends.map((end) => end.getTime()))), 1) : null
  const end = dayAfter(placedBlocks.flatMap(({ weeks }) => weeks.map((week) => week.end)))
  const storedEnd = dayAfter(stored.flatMap(({ weeks }) => weeks.map((week) => week.dates.end)))

  return {
    blocks: placedBlocks,
    /** The day after the last week. */
    end: end ?? planDay,
    isEndMoved: end?.getTime() !== storedEnd?.getTime(),
    /** The first day whose week was added, removed or moved. */
    firstChangedDay: [
      ...removed.map((week) => week.start),
      ...placedBlocks.flatMap(({ weeks }) =>
        weeks.flatMap(({ isNew, start, shiftDays }) =>
          isNew ? [start] : shiftDays ? [start, addUtcDays(start, -shiftDays)] : []
        )
      )
    ].reduce<Date | null>((first, day) => (first && first <= day ? first : day), null)
  }
}

/**
 * Puts blocks in another order: one behind the other, each with the free days that it had before
 * it. Blocks that overlap stay so, but none takes the days of another one.
 */
function restack(
  planStart: Date,
  stored: Array<ReturnType<typeof storedWeeksOf>>,
  planned: TimelineBlock[],
  blocks: Array<{ id?: string }>
) {
  const dayAfter = (weeks: Array<{ dates?: { end: Date } }>) =>
    addUtcDays(new Date(Math.max(...weeks.map((week) => week.dates!.end.getTime()))), 1)
  let cursor = planStart
  let previousId: string | undefined
  return planned.map((block, blockIndex): TimelineBlock => {
    const { id } = blocks[blockIndex]!
    const index = stored.findIndex((entry) => entry.id === id)
    if (index === -1) return block
    const before = stored[index - 1]
    const free = before ? calendarDaysBetween(dayAfter(before.weeks), block.startDate!) : 0
    const start = addUtcDays(cursor, before?.id === previousId ? free : Math.max(0, free))
    const days = calendarDaysBetween(block.startDate!, start)
    const weeks = block.weeks.map((week) =>
      week.dates
        ? {
            ...week,
            dates: {
              start: addUtcDays(week.dates.start, days),
              end: addUtcDays(week.dates.end, days)
            }
          }
        : week
    )
    const dated = weeks.filter((week) => week.dates)
    if (dated.length) cursor = dayAfter(dated)
    previousId = id
    return { ...block, startDate: start, weeks }
  })
}

/** The first day of each block after an edit of the plan's timeline. */
export const planBlockStarts = (...edit: Parameters<typeof placeTimeline>): Date[] =>
  placeTimeline(...edit).blocks.map(({ start }) => start)
