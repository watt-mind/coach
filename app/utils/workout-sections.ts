/**
 * Which stream sections a workout has. They follow the recorded streams, not the source, so that
 * every recording is treated alike. An absent signal is stored as an empty stream.
 */

const has = (stream: unknown) => Array.isArray(stream) && stream.length > 0

const hasEffort = (streams: any) => has(streams?.watts) || has(streams?.heartrate)

/** Intervals need a time line and something to detect them on. */
export function hasIntervalSection(workout: any): boolean {
  const streams = workout?.streams
  return has(streams?.time) && (hasEffort(streams) || has(streams.velocity))
}

/** Zones come from power or heart rate, or from stored zone times. */
export function hasZoneSection(workout: any): boolean {
  const streams = workout?.streams
  return hasEffort(streams) || has(streams?.hrZoneTimes) || has(streams?.powerZoneTimes)
}
