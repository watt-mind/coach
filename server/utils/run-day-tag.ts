/** Marks a run with the athlete's calendar day that it works on. */
export const runDayTag = (day: Date | string) =>
  `day:${(typeof day === 'string' ? day : day.toISOString()).slice(0, 10)}`
