import { calendarDaysBetween, eventLastDay } from '../../../shared/event-dates'
import { formatDateUTC, formatStoredDay } from '../date'
import { addUtcDays } from './insert-weeks'

export type PlanBlockDates = {
  startDate: Date
  durationWeeks: number
  weeks?: Array<{ endDate: Date }>
}

/** The last day of the last week of a plan as YYYY-MM-DD, or null for a plan without blocks. */
export function planLastDay(blocks: PlanBlockDates[]): string | null {
  const ends = blocks.flatMap((block) => [
    addUtcDays(block.startDate, block.durationWeeks * 7 - 1),
    ...(block.weeks ?? []).map((week) => week.endDate)
  ])
  return (
    ends
      .map((day) => formatDateUTC(day))
      .sort()
      .at(-1) ?? null
  )
}

/** The first day of the first block of a plan as YYYY-MM-DD, or null for a plan without blocks. */
export function planFirstDay(blocks: PlanBlockDates[]): string | null {
  return blocks.map(({ startDate }) => formatDateUTC(startDate)).sort()[0] ?? null
}

/**
 * Whether every week of a plan is over. Nothing changes its status then: it stays ACTIVE, so that
 * the athlete can still extend it, but it is no longer what they train by.
 */
export function isPlanOver(blocks: PlanBlockDates[], today: Date): boolean {
  const lastDay = planLastDay(blocks)
  return lastDay !== null && lastDay < formatDateUTC(today)
}

export type GoalWithRaces = {
  type?: string | null
  targetDate?: Date | null
  eventDate?: Date | null
  events?: Array<{ date: Date; endDate?: Date | null }>
}

/**
 * What AI prompts say about a plan whose last week does not hold the race of its goal, for example
 * because the race was moved. Empty when a race is in that week, when all are over, or without any.
 */
export function describePlanRaceGap(
  plan: { blocks: PlanBlockDates[]; targetDate?: Date | null },
  goal: GoalWithRaces | null | undefined,
  timezone: string,
  today: Date
): string {
  if (!goal) return ''
  const planEnd = planLastDay(plan.blocks)
  if (!planEnd) return ''
  const typedDay = goal.eventDate ?? (goal.type === 'EVENT' ? goal.targetDate : null)
  const races = goal.events?.length
    ? goal.events.map((race) => ({ first: formatDateUTC(race.date), last: eventLastDay(race) }))
    : typedDay
      ? [formatStoredDay(typedDay, timezone)].map((day) => ({ first: day, last: day }))
      : []
  const lastWeekStart = formatDateUTC(addUtcDays(new Date(planEnd), -6))
  if (races.some(({ first, last }) => first <= planEnd && last >= lastWeekStart)) return ''

  // A plan can prepare for an earlier race of its goal.
  const planDay = plan.targetDate && formatStoredDay(plan.targetDate, timezone)
  const race =
    races.find(({ first, last }) => planDay === last || planDay === first) ??
    races.sort((a, b) => a.last.localeCompare(b.last)).at(-1)
  if (!race || race.last < formatDateUTC(today)) return ''

  const span = (days: number) => {
    const weeks = Math.floor(days / 7)
    if (days === 1) return '1 day'
    return weeks ? `${days} days (${weeks} week${weeks > 1 ? 's' : ''})` : `${days} days`
  }
  return race.first > planEnd
    ? `The plan ends on ${planEnd}, ${span(calendarDaysBetween(planEnd, race.first))} before the race on ${race.first}. Its last week does not lead into the race, so it is no race week and no final taper. The plan has to be extended to reach the race.`
    : `The race ends on ${race.last}, ${span(calendarDaysBetween(race.last, planEnd))} before the plan ends on ${planEnd}. Taper for the race in the days before it, and do not treat the last week of the plan as the taper or the race week.`
}
