/** A weekday as templates count it: Monday = 0 to Sunday = 6, on the UTC date. */
const weekdayOf = (date: Date) => (date.getUTCDay() + 6) % 7

/**
 * The weekday a template workout belongs to. Older templates have no `dayIndex`; their date
 * tells it.
 */
export function templateWeekday(workout: { dayIndex?: number | null; date: Date | string }) {
  return workout.dayIndex ?? weekdayOf(new Date(workout.date))
}

/**
 * The weekday a workout of any plan is on. In a plan on the calendar its date tells it: moving a
 * workout changes only the date.
 */
export function planWeekday(
  plan: { isTemplate?: boolean | null },
  workout: Parameters<typeof templateWeekday>[0]
) {
  return plan.isTemplate === false ? weekdayOf(new Date(workout.date)) : templateWeekday(workout)
}

/** The date of that weekday within the 7 days that begin on `weekStart`, which is any weekday. */
export function templateWorkoutDate(weekStart: Date, weekday: number) {
  const date = new Date(weekStart)
  date.setUTCDate(date.getUTCDate() + ((((weekday - weekdayOf(weekStart)) % 7) + 7) % 7))
  return date
}
