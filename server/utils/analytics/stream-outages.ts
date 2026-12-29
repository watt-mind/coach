import { estimatePauseGapSeconds } from '../../../shared/sample-clock'

/**
 * The sampled points of one series, with the outages that its line must not cross: pairs of readings,
 * as positions among the points. The line goes on over a shorter gap, such as a lost sample. What is
 * short depends on how often the device records. A reading that no line reaches gets a dot.
 */
export function drawSeries(sampled: number[], values: (number | null)[], times: number[]) {
  const timeAt = (i: number) => (times.length >= values.length ? times[i]! : i)
  const longestGap = estimatePauseGapSeconds(values.map((_, i) => timeAt(i)))
  const readings = sampled.flatMap((index, position) =>
    values[index] == null ? [] : [{ index, position }]
  )
  const crossesOutage = (from: number, to: number) => {
    let latest = from
    for (let i = from + 1; i <= to; i++) {
      if (values[i] == null) continue
      if (timeAt(i) - timeAt(latest) > longestGap) return true
      latest = i
    }
    return false
  }

  const outages: [from: number, to: number][] = []
  const pointRadius = sampled.map(() => 0)
  let isReached = false
  readings.forEach(({ index, position }, i) => {
    const next = readings[i + 1]
    const reachesNext = Boolean(next) && !crossesOutage(index, next!.index)
    if (next && !reachesNext) outages.push([position, next.position])
    if (!isReached && !reachesNext) pointRadius[position] = 3
    isReached = reachesNext
  })
  return { outages, pointRadius: pointRadius.includes(3) ? pointRadius : 0 }
}
