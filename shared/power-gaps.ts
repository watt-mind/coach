/** From the first to the last sample without a reading, in seconds of the time stream. */
export type PowerGap = [from: number, to: number]

/**
 * The stored power with null where the meter was off for long. The stream itself holds zeros there,
 * because its column takes no nulls. Real zeros and short coasting stay. Recordings from before the
 * gaps were kept come back unchanged.
 */
export function measuredPower(streams: {
  watts?: unknown
  time?: unknown
  extrasMeta?: unknown
}): (number | null)[] {
  const { watts, time } = streams
  if (!Array.isArray(watts)) return []
  const gaps = (streams.extrasMeta as { powerReadings?: { gaps?: PowerGap[] } } | null | undefined)
    ?.powerReadings?.gaps
  if (!gaps?.length || !Array.isArray(time) || time.length !== watts.length) return watts
  return watts.map((value, i) =>
    !(value > 0) && gaps.some(([from, to]) => time[i] >= from && time[i] <= to) ? null : value
  )
}
