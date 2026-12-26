export function publicPlanDay(workout: { date?: string | Date | null; dayIndex?: number }) {
  if (workout.date == null) return workout.dayIndex
  const day = new Date(workout.date).getUTCDay()
  return Number.isNaN(day) ? undefined : (day + 6) % 7
}
