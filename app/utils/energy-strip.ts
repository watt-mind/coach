import type { EnergyPoint } from '~/types/nutrition'

export type WavePoint = Pick<EnergyPoint, 'time' | 'timestamp' | 'level'> & { dateKey: string }

/** What a day's curve rests on, from the server. */
export interface WaveDay {
  dateKey: string
  /** Food that was logged, the assumption that the athlete ate about what they burned, or the plan. */
  intake: 'logged' | 'assumed' | 'projected'
  hasWorkout: boolean
}

export interface EnergyDay {
  /** `x` is the share of the local day that has passed, 0 to 100. */
  points: { x: number; level: number; time: string; timestamp: number }[]
  lowest: { x: number; level: number; time: string }
}

const DAY_MS = 24 * 60 * 60 * 1000

/** One local day, which can be 23 or 25 hours long. The next midnight closes it. */
export function toEnergyDay(points: WavePoint[]): EnergyDay | null {
  const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp)
  const first = sorted[0]
  const last = sorted.at(-1)
  if (!first || !last) return null

  const closesDay = last !== first && last.time === '00:00'
  const length = closesDay ? last.timestamp - first.timestamp : DAY_MS
  const placed = sorted.map(({ level, time, timestamp }) => ({
    x: Math.min(100, ((timestamp - first.timestamp) / length) * 100),
    level,
    time,
    timestamp
  }))
  const lowest = placed.reduce((low, point) => (point.level < low.level ? point : low))
  return { points: placed, lowest }
}

/**
 * The level at the bottom of the strip, the same for every week of the month. Most days stay in the
 * upper half, where a scale down to zero would draw every session as a scratch. Below the lowest
 * point there is room for its number.
 */
export function energyScaleFloor(points: Pick<WavePoint, 'level'>[]): number {
  const lowest = points.reduce((low, point) => Math.min(low, point.level), 100)
  return Math.max(0, Math.min(50, Math.floor(lowest / 10) * 10 - 30))
}
