/** GPS records a run of the full distance up to this much short. */
export const DISTANCE_TOLERANCE = 0.002

/**
 * The shortest time over exactly `target` meters, with the start or the finish between two samples.
 * A recording that ends slightly short counts as the full distance at the pace it was run in.
 */
export function fastestTimeOver(
  times: number[],
  distances: number[],
  target: number
): number | null {
  const last = distances.length - 1
  const total = distances[last]! - distances[0]!
  if (!(total >= target * (1 - DISTANCE_TOLERANCE)) || total <= 0) return null
  if (total < target) {
    // Standing before the start and after the finish is not part of the run
    const start = distances.findLastIndex((meters) => meters === distances[0])
    const end = distances.indexOf(distances[last]!)
    return ((times[end]! - times[start]!) * target) / total
  }

  const timeBetween = (i: number, meters: number) =>
    times[i]! +
    ((meters - distances[i]!) / (distances[i + 1]! - distances[i]!)) * (times[i + 1]! - times[i]!)

  // The fastest stretch starts or finishes on a sample
  let best = Infinity
  for (let start = 0, end = 0; start <= last; start++) {
    const finish = distances[start]! + target
    while (end <= last && distances[end]! < finish) end++
    if (end > last) break
    best = Math.min(best, timeBetween(end - 1, finish) - times[start]!)
  }
  for (let end = 0, start = 0; end <= last; end++) {
    const from = distances[end]! - target
    if (from < distances[0]!) continue
    while (distances[start + 1]! <= from) start++
    best = Math.min(best, times[end]! - timeBetween(start, from))
  }
  return best
}

/** Faster than any sprinter (m/s): the position jumped. */
const MAX_RUN_SPEED = 12.5
/** Nobody starts this fast from standing (m/s): the device only updates the distance now and then. */
const MAX_START_SPEED = 7
/** The pace at which a late update was run, when nothing else tells (m/s). */
const LATE_UPDATE_SPEED = 2.5

/** Whether the distance soon goes back, so that a sudden gain was a wrong value and not a late one. */
function isTakenBack(times: number[], distances: number[], at: number, gain: number): boolean {
  const limit = Number(distances[at]) - gain / 2
  // As long as the gain would have taken to run
  const until = Number(times[at]) + gain / LATE_UPDATE_SPEED
  for (let i = at + 1; i < distances.length && !(Number(times[i]) > until); i++) {
    if (Number(distances[i] ?? NaN) < limit) return true
  }
  return false
}

/**
 * The samples with a time and a distance, which never goes back. Distance that arrived late is
 * spread over the time in which it stood still, and jumps of the position do not count.
 */
export function cleanTrack(times: number[], distances: number[]): [number[], number[]] {
  const at: number[] = []
  const meters: number[] = []
  let reference = 0
  // Meters that jumps put the position off, and when they started: a smaller one within a larger one
  const jumps: { off: number; since: number }[] = []
  for (let i = 0; i < distances.length; i++) {
    const time = Number(times[i] ?? NaN)
    const distance = Number(distances[i] ?? NaN)
    if (!Number.isFinite(time) || !Number.isFinite(distance)) continue
    if (at.length === 0) {
      at.push(time)
      meters.push(0)
      reference = distance
      continue
    }
    if (time <= at.at(-1)!) continue

    const total = meters.at(-1)!
    const gain = Math.max(0, distance - reference)
    if (
      gain / (time - at.at(-1)!) > MAX_START_SPEED &&
      meters.at(-2) === total &&
      !isTakenBack(times, distances, i, gain)
    ) {
      while (meters.at(-2) === total && time - at.at(-1)! < gain / LATE_UPDATE_SPEED) {
        at.pop()
        meters.pop()
      }
    }
    const elapsed = time - at.at(-1)!
    const isJump = gain / elapsed > MAX_RUN_SPEED
    // After a wrong value the distance goes back to where it was. A smaller step back is noise.
    let drop = reference - distance
    let isRecovery = false
    if (isJump) {
      // The athlete ran on during the jump
      const off = gain - MAX_START_SPEED * elapsed
      while (jumps.length > 0 && jumps.at(-1)!.off <= off) jumps.pop()
      jumps.push({ off, since: at.at(-1)! })
    }
    while (jumps.length > 0 && drop >= jumps.at(-1)!.off / 2) {
      const { off, since } = jumps.pop()!
      isRecovery = true
      const left = off - drop
      if (left > MAX_RUN_SPEED * (time - since)) {
        jumps.push({ off: left, since })
        break
      }
      drop -= off
    }
    if (isRecovery || distance > reference) reference = distance
    at.push(time)
    meters.push(isJump ? total : total + gain)
  }
  return [at, meters]
}
