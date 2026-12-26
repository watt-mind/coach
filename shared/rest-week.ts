/**
 * A week the athlete set to 0 hours, which gets no generated sessions. Setting the hours to 0 also
 * sets the TSS target to 0. A 0 that was only stored for a missing volume comes with the TSS of the
 * generated sessions, so it is not taken for one.
 */
export function isRestWeek(week: {
  volumeTargetMinutes?: number | null
  tssTarget?: number | null
}): boolean {
  return week.volumeTargetMinutes === 0 && !week.tssTarget
}
