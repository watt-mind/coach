/**
 * Performance Metrics Utility
 *
 * Implements advanced analytics for workout analysis:
 * 1. W' Balance (Anaerobic Work Capacity)
 * 2. Efficiency Factor (EF) Decay
 * 3. Cadence/Power Profiling (Quadrants)
 */

import { averageByTime, halfTimeIndex, sampleClock, type Interval } from './interval-detection'

interface WPrimeBalanceResult {
  /** Null while the power meter was off. */
  wPrimeBalance: (number | null)[]
  minWPrimeBalance: number
  /** The full reserve that the balance starts from, in joules. */
  capacity: number
  /** The most that was used of it at once, in joules. */
  maxDepletion: number
}

/** Used when neither the workout nor the sport settings say more. */
export const DEFAULT_W_PRIME = 20000

interface EfficiencyFactorResult {
  efStream: number[]
  totalDecay: number // Percentage decay
  firstHalfAvg: number
  secondHalfAvg: number
}

interface QuadrantAnalysisResult {
  distribution: {
    q1: number // High Power, High Cadence (Neuromuscular)
    q2: number // High Power, Low Cadence (Muscular Force)
    q3: number // Low Power, Low Cadence (Endurance/Recovery)
    q4: number // Low Power, High Cadence (Spinning)
  }
  seconds: {
    q1: number
    q2: number
    q3: number
    q4: number
  }
}

interface FatigueSensitivityResult {
  firstPartAvg: number
  lastPartAvg: number
  decay: number
  isSignificant: boolean
}

interface StabilityMetrics {
  overallCoV: number // Coefficient of Variation
  intervalStability: Array<{
    index: number
    cov: number
    label: string
  }>
}

/** Seconds per sample and pauses, or one second per sample without a matching time stream. */
function clockFor(timeStream: number[] | undefined, length: number) {
  return timeStream?.length === length
    ? sampleClock(timeStream)
    : { seconds: Array<number>(length).fill(1), pauses: Array<number>(length).fill(0) }
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

/**
 * Calculate Fatigue Sensitivity (Late-Workout Fade)
 * Compares Efficiency Factor (Power/HR) in the first 20% vs last 20%
 */
export function calculateFatigueSensitivity(
  powerStream: number[],
  hrStream: number[],
  timeStream: number[]
): FatigueSensitivityResult | null {
  if (powerStream.length !== hrStream.length) return null

  const { seconds } = clockFor(timeStream, powerStream.length)
  if (sum(seconds) < 600) return null

  const efValues: number[] = []
  const efSeconds: number[] = []
  for (let i = 0; i < powerStream.length; i++) {
    const power = powerStream[i]!
    const hr = hrStream[i]!
    if (hr > 40 && power > 10) {
      efValues.push(power / hr)
      efSeconds.push(seconds[i]!)
    }
  }

  const validSeconds = sum(efSeconds)
  if (validSeconds < 100) return null

  const averageOfFirst = (values: number[], weights: number[]) => {
    let left = validSeconds * 0.2
    const shares = weights.map((weight) => {
      const share = Math.min(weight, left)
      left -= share
      return share
    })
    return averageByTime(values, shares) ?? 0
  }
  const firstPartAvg = averageOfFirst(efValues, efSeconds)
  const lastPartAvg = averageOfFirst([...efValues].reverse(), [...efSeconds].reverse())

  const decay = firstPartAvg > 0 ? ((firstPartAvg - lastPartAvg) / firstPartAvg) * 100 : 0

  return {
    firstPartAvg,
    lastPartAvg,
    decay,
    isSignificant: Math.abs(decay) > 5
  }
}

/**
 * Minimal structural shape `calculateStabilityMetrics` needs from an interval.
 *
 * Deliberately NOT the full `Interval` from `./interval-detection`: callers pass
 * a mix of detected `Interval` objects and ad-hoc rep bounds built inline (see
 * `repScopedStabilityCoV` in `workout-analysis-facts.ts`). A missing
 * `start_index` / `end_index` or a misspelled `type` is a compile error instead
 * of a silent `NaN` or an empty result.
 */
export interface StabilityInterval {
  type?: Interval['type']
  start_index: number
  end_index: number
}

/** Slower than this (m/s) is standing still. The default below is for watts and rpm. */
export const MOVING_SPEED = 0.5

/**
 * Calculate Stability Metrics (Consistency)
 * Uses Coefficient of Variation (StdDev / Mean)
 *
 * `overallCoV` leaves out samples of `activeAbove` or less: coasting and stops. Set
 * `skipInactiveInIntervals` to leave them out of the intervals too. Returns null when
 * nothing is left, for example for a sensor that only sent zeros.
 */
export function calculateStabilityMetrics(
  stream: number[],
  intervals: StabilityInterval[] = [],
  {
    activeAbove = 10,
    skipInactiveInIntervals = false
  }: { activeAbove?: number; skipInactiveInIntervals?: boolean } = {}
): StabilityMetrics | null {
  if (!stream || stream.length === 0) return null

  const getCoV = (data: number[]) => {
    if (data.length < 2) return null
    const mean = data.reduce((a, b) => a + b, 0) / data.length
    if (mean === 0) return null
    const variance = data.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / data.length
    return (Math.sqrt(variance) / mean) * 100
  }

  const active = (samples: number[]) => samples.filter((v) => v > activeAbove)

  const overallCoV = getCoV(active(stream))
  if (overallCoV === null) return null

  const intervalStability = intervals
    // STEADY is the whole-session block emitted for a continuous ride/run
    // (CW-383). Its coefficient of variation is exactly the number a steady
    // session cares about, so it belongs here alongside WORK reps.
    .filter((interval) => interval.type === 'WORK' || interval.type === 'STEADY')
    .flatMap((interval, idx) => {
      const segment = stream.slice(interval.start_index, interval.end_index + 1)
      const cov = getCoV(skipInactiveInIntervals ? active(segment) : segment)
      return cov === null ? [] : [{ index: idx, cov, label: `Interval ${idx + 1}` }]
    })

  return {
    overallCoV,
    intervalStability
  }
}

/**
 * Calculate W' Balance (Anaerobic Battery)
 *
 * Tracks the depletion and replenishment of anaerobic work capacity.
 * Based on the Skiba (2012) model. A pause in the recording counts as rest, like in the power curve.
 * Null power means that the meter was off: nobody knows the balance then, so it goes on afterwards
 * from the last known one.
 */
export function calculateWPrimeBalance(
  powerStream: (number | null)[],
  timeStream: number[],
  ftp: number,
  wPrime: number = DEFAULT_W_PRIME
): WPrimeBalanceResult {
  const wPrimeBalance: (number | null)[] = []
  let currentWPrime = wPrime
  let minWPrimeBalance = wPrime

  const { seconds, pauses } = clockFor(timeStream, powerStream.length)

  // Recovery: Exponential recharge (Skiba 2012 model)
  // W'bal = W' - (W' - W'bal_prev) * e^(-t/tau)
  // tau = 546 * e^(-0.01 * (CP - Power)) + 316
  const recharge = (power: number, duration: number) => {
    const tau = 546 * Math.exp(-0.01 * Math.max(0, ftp - power)) + 316
    currentWPrime = wPrime - (wPrime - currentWPrime) * Math.exp(-duration / tau)
  }

  // Iterate through each data point
  for (let i = 0; i < powerStream.length; i++) {
    const power = powerStream[i] ?? null
    // The first sample has no time before it
    const interval = i > 0 ? seconds[i]! : 1
    if (pauses[i]! > 0) recharge(0, pauses[i]!)
    if (power === null) {
      wPrimeBalance.push(null)
      continue
    }

    if (power > ftp) {
      // Depletion: Linear drain
      // W'bal = W'bal - (Power - CP) * t
      currentWPrime -= (power - ftp) * interval
    } else {
      recharge(power, interval)
    }

    // Clamp to max W' (cannot recover more than full capacity)
    if (currentWPrime > wPrime) currentWPrime = wPrime

    wPrimeBalance.push(currentWPrime)

    if (currentWPrime < minWPrimeBalance) minWPrimeBalance = currentWPrime
  }

  return {
    wPrimeBalance,
    minWPrimeBalance,
    capacity: wPrime,
    maxDepletion: wPrime - minWPrimeBalance
  }
}

/**
 * Calculate Efficiency Factor (EF) Decay
 *
 * Measures aerobic decoupling by tracking Power:HR ratio over time.
 * Uses a rolling average to smooth the data.
 */
export function calculateEfficiencyFactorDecay(
  powerStream: number[],
  hrStream: number[],
  timeStream: number[],
  windowSizeSeconds: number = 300 // 5 minute rolling average
): EfficiencyFactorResult | null {
  if (powerStream.length !== hrStream.length || powerStream.length === 0) {
    return null
  }

  const rawEF: number[] = []
  const smoothedEF: number[] = []

  // 1. Calculate raw EF for valid points
  for (let i = 0; i < powerStream.length; i++) {
    const power = powerStream[i]!
    const hr = hrStream[i]!

    // Avoid division by zero and unrealistic HR values (e.g. < 40)
    if (hr > 40) {
      rawEF.push(power / hr)
    } else {
      rawEF.push(0) // or null? keeping 0 for now to maintain array length
    }
  }

  // 2. Apply rolling average over the seconds that were recorded
  const { seconds } = clockFor(timeStream, rawEF.length)
  const startOf = new Float64Array(rawEF.length + 1)
  const efSums = new Float64Array(rawEF.length + 1)
  const validSeconds = new Float64Array(rawEF.length + 1)
  for (let i = 0; i < rawEF.length; i++) {
    const valid = rawEF[i]! > 0 ? seconds[i]! : 0
    startOf[i + 1] = startOf[i]! + seconds[i]!
    efSums[i + 1] = efSums[i]! + (valid && rawEF[i]! * valid)
    validSeconds[i + 1] = validSeconds[i]! + valid
  }

  const half = windowSizeSeconds / 2
  let start = 0
  let end = 0
  for (let i = 0; i < rawEF.length; i++) {
    while (startOf[start]! < startOf[i]! - half) start++
    while (end < rawEF.length && startOf[end]! < startOf[i]! + half) end++
    const covered = validSeconds[end]! - validSeconds[start]!
    smoothedEF.push(covered > 0 ? (efSums[end]! - efSums[start]!) / covered : 0)
  }

  // 3. Calculate Decay (First Half vs Second Half of the recorded time)
  const midpoint = halfTimeIndex(seconds)
  const averageBetween = (from: number, to?: number) => {
    const values = smoothedEF.slice(from, to)
    const weights = seconds.slice(from, to).map((weight, i) => (values[i]! > 0 ? weight : 0))
    return averageByTime(values, weights) ?? 0
  }

  const firstHalfAvg = averageBetween(0, midpoint)
  const secondHalfAvg = averageBetween(midpoint)

  // Decay is percentage drop.
  // If EF drops, efficiency is worsening (higher HR for same Power).
  // Decoupling is typically defined as: (FirstHalf - SecondHalf) / FirstHalf * 100?
  // Actually, aerobic decoupling (Pw:HR) is usually calculated as:
  // (Avg Power 1st Half / Avg HR 1st Half) vs (Avg Power 2nd Half / Avg HR 2nd Half).
  // A positive decoupling means efficiency decreased (EF went down).
  // Standard formula: ((EF1 - EF2) / EF1) * 100

  let totalDecay = 0
  if (firstHalfAvg > 0) {
    totalDecay = ((firstHalfAvg - secondHalfAvg) / firstHalfAvg) * 100
  }

  return {
    efStream: smoothedEF,
    totalDecay,
    firstHalfAvg,
    secondHalfAvg
  }
}

/**
 * Calculate Quadrant Analysis (Cadence vs Power)
 */
export function calculateQuadrantAnalysis(
  /** Null where the power meter was off. */
  powerStream: (number | null)[],
  cadenceStream: number[],
  ftp: number,
  targetCadence: number = 90,
  timeStream?: number[]
): QuadrantAnalysisResult | null {
  if (powerStream.length !== cadenceStream.length || powerStream.length === 0) {
    return null
  }

  // Thresholds
  const powerThreshold = ftp // Standard is FTP (or sometimes a % of FTP like 80-100%)
  // Using FTP as the axis split is standard for Quadrant Analysis.
  const cadenceThreshold = targetCadence

  const seconds = {
    q1: 0,
    q2: 0,
    q3: 0,
    q4: 0
  }

  let totalValidSeconds = 0
  const { seconds: covered } = clockFor(timeStream, powerStream.length)

  for (let i = 0; i < powerStream.length; i++) {
    const power = powerStream[i]
    if (power === null || power === undefined) continue
    const cadence = cadenceStream[i]!

    // Ignore zeros/coasting for quadrant distribution?
    // Usually QA includes everything, but zeros skew Q3/Q4 massively.
    // Let's include everything but maybe note that Q3/Q4 includes coasting.
    // Or filter out non-pedaling?
    // Let's filter out non-pedaling (cadence < 10 or power < 10) to see "Pedaling Style".

    if (cadence < 10 && power < 10) continue // Coasting/Stopping

    totalValidSeconds += covered[i]!

    if (power >= powerThreshold && cadence >= cadenceThreshold) {
      seconds.q1 += covered[i]! // High Power, High Cadence (Sprint)
    } else if (power >= powerThreshold && cadence < cadenceThreshold) {
      seconds.q2 += covered[i]! // High Power, Low Cadence (Grind)
    } else if (power < powerThreshold && cadence < cadenceThreshold) {
      seconds.q3 += covered[i]! // Low Power, Low Cadence (Recovery/Endurance)
    } else {
      seconds.q4 += covered[i]! // Low Power, High Cadence (Spinning)
    }
  }

  if (totalValidSeconds === 0) return null

  return {
    seconds,
    distribution: {
      q1: (seconds.q1 / totalValidSeconds) * 100,
      q2: (seconds.q2 / totalValidSeconds) * 100,
      q3: (seconds.q3 / totalValidSeconds) * 100,
      q4: (seconds.q4 / totalValidSeconds) * 100
    }
  }
}
