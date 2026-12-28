/**
 * Where each stored lap ends on the clock of the streams. `time` leaves out pauses, which the
 * streams contain; laps from before that was told apart have no `endTime` and simply add up.
 */
export function lapEndTimes(laps: { time?: number; endTime?: number }[]): number[] {
  let end = 0
  return laps.map((lap) => (end = lap.endTime ?? end + (Number(lap.time) || 0)))
}
