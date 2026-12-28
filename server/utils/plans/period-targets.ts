import { isRestWeek } from '../../../shared/rest-week'
import { calendarDaysBetween } from '../../../shared/event-dates'
import { formatDateUTC } from '../date'
import { ownTssTarget } from './week-targets'

type PlanWeek = Parameters<typeof ownTssTarget>[0] & { startDate: Date; endDate: Date }

/**
 * What plan weeks ask of the days from `start` to `end`: each day takes its share of the targets of
 * its week. Null when a day has no plan week. A TSS target is null when a week has none.
 */
export function planTargetsForPeriod(weeks: PlanWeek[], start: Date, end: Date) {
  let minutes = 0
  let tss: number | null = 0
  let ownTss: number | null = 0
  for (let day = start.getTime(); day <= end.getTime(); day += 86400000) {
    const date = formatDateUTC(new Date(day))
    const week = weeks.find(
      (w) => date >= formatDateUTC(w.startDate) && date <= formatDateUTC(w.endDate)
    )
    if (!week) return null
    const length = calendarDaysBetween(week.startDate, week.endDate) + 1
    minutes += (week.volumeTargetMinutes || 0) / length
    if (isRestWeek(week)) continue
    const own = ownTssTarget(week)
    tss = tss === null || !week.tssTarget ? null : tss + week.tssTarget / length
    ownTss = ownTss === null || !own ? null : ownTss + own / length
  }
  const rounded = (value: number | null) => (value ? Math.round(value) : null)
  return {
    volumeTargetMinutes: rounded(minutes),
    tssTarget: rounded(tss),
    ownTssTarget: rounded(ownTss)
  }
}
