/**
 * Where each sample sits in the workout, in percent of elapsed time. Charts and
 * summaries must share this, or a zoomed range picks different samples.
 *
 * Falls back to the sample position when the time stream does not cover them.
 */
export function percentCompleteAxis(time: number[], length: number = time.length): number[] {
  const total = Number(time[time.length - 1]) || 0
  const timed = total > 0 && time.length >= length
  return Array.from({ length }, (_, index) =>
    timed ? (time[index]! / total) * 100 : length === 1 ? 100 : (index / (length - 1)) * 100
  )
}
