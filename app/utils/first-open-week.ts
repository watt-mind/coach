import { isRestWeek } from '~~/shared/rest-week'

/** The first week of a plan, from the athlete's `today` on, that is to get workouts. */
export function firstOpenWeek(weeks: any[], today: Date) {
  return weeks.find((week) => new Date(week.endDate) >= today && !isRestWeek(week))
}
