import { describe, it, expect } from 'vitest'
import {
  calculateFatigueSensitivity,
  calculateStabilityMetrics,
  MOVING_SPEED,
  calculateWPrimeBalance,
  calculateEfficiencyFactorDecay,
  calculateQuadrantAnalysis,
  type StabilityInterval
} from '../../../../server/utils/performance-metrics'
import { detectSurgesAndFades, type Interval } from '../../../../server/utils/interval-detection'

describe('Performance Metrics Utils', () => {
  describe('calculateFatigueSensitivity', () => {
    it('should return null if streams mismatch or too short', () => {
      expect(calculateFatigueSensitivity([], [], [])).toBeNull()
      expect(
        calculateFatigueSensitivity(
          new Array(500).fill(100),
          new Array(500).fill(100),
          new Array(500).fill(1)
        )
      ).toBeNull()
    })

    it('should calculate decay correctly', () => {
      // 1000 points.
      // First 200 (20%): Power=200, HR=100 -> EF=2.0
      // Last 200 (20%): Power=200, HR=110 -> EF=1.818
      // Decay = (2.0 - 1.818) / 2.0 = 0.091 -> 9.1%

      const length = 1000
      const power = new Array(length).fill(200)
      const hr = new Array(length).fill(100)
      const time = new Array(length).fill(0) // Not used in logic currently

      // Update last 200 HR to 110
      for (let i = 800; i < 1000; i++) {
        hr[i] = 110
      }

      const result = calculateFatigueSensitivity(power, hr, time)
      expect(result).not.toBeNull()
      expect(result!.firstPartAvg).toBeCloseTo(2.0)
      expect(result!.lastPartAvg).toBeCloseTo(1.818, 3)
      expect(result!.decay).toBeCloseTo(9.09, 1)
      expect(result!.isSignificant).toBe(true)
    })
  })

  describe('calculateStabilityMetrics', () => {
    it('should return null for empty stream', () => {
      expect(calculateStabilityMetrics([])).toBeNull()
    })

    it('should calculate CoV', () => {
      // Stream: 100, 110, 90. Mean = 100.
      // Variance = ((0)^2 + (10)^2 + (-10)^2) / 3 = 200/3 = 66.66
      // StdDev = sqrt(66.66) = 8.16
      // CoV = 8.16 / 100 * 100 = 8.16%

      const stream = [100, 110, 90]
      const result = calculateStabilityMetrics(stream)

      expect(result).not.toBeNull()
      expect(result!.overallCoV).toBeCloseTo(8.16, 2)
    })

    it('should calculate the CoV of a run in m/s without its stops (CW-535)', () => {
      const stream = [3, 3.3, 2.7, 0, 0, 3, 3.3, 2.7]

      const result = calculateStabilityMetrics(stream, [], { activeAbove: MOVING_SPEED })
      expect(result!.overallCoV).toBeCloseTo(8.16, 2)
    })

    it('should return null for a sensor that only sent zeros (CW-535)', () => {
      expect(
        calculateStabilityMetrics([0, 0, 0, 0], [{ type: 'WORK', start_index: 0, end_index: 3 }])
      ).toBeNull()
    })

    it('should count zeros inside an interval unless asked to skip them (CW-535)', () => {
      const stream = [90, 92, 0, 0, 91, 89]
      const intervals: StabilityInterval[] = [{ type: 'WORK', start_index: 0, end_index: 5 }]
      const covOf = (skipInactiveInIntervals: boolean) =>
        calculateStabilityMetrics(stream, intervals, { skipInactiveInIntervals })!
          .intervalStability[0]!.cov

      expect(covOf(false)).toBeGreaterThan(50)
      expect(covOf(true)).toBeLessThan(2)
    })

    it('should calculate interval stability', () => {
      const stream = [100, 100, 100, 100, 100] // Perfect stability
      const intervals: StabilityInterval[] = [
        { type: 'WORK', start_index: 0, end_index: 2 },
        { type: 'RECOVERY', start_index: 3, end_index: 4 }
      ]

      const result = calculateStabilityMetrics(stream, intervals)

      expect(result!.intervalStability).toHaveLength(1)
      expect(result!.intervalStability[0].cov).toBe(0)
    })

    it('should select exactly the WORK and STEADY segments and skip everything else', () => {
      // Index:      0    1    2  |  3   4  |   5    6   7  |   8    9
      // Type:      <---WORK--->  | RECOV.  | <--STEADY-->  | <-COOLDOWN->
      const stream = [100, 100, 100, 50, 50, 100, 110, 90, 300, 300]

      const intervals: StabilityInterval[] = [
        { type: 'WORK', start_index: 0, end_index: 2 },
        { type: 'RECOVERY', start_index: 3, end_index: 4 },
        { type: 'STEADY', start_index: 5, end_index: 7 },
        { type: 'COOLDOWN', start_index: 8, end_index: 9 }
      ]

      const result = calculateStabilityMetrics(stream, intervals)

      // Only WORK + STEADY survive the filter, and they are re-indexed from 0.
      expect(result!.intervalStability).toEqual([
        { index: 0, cov: 0, label: 'Interval 1' },
        { index: 1, cov: expect.closeTo(8.16, 2), label: 'Interval 2' }
      ])
    })

    it('should skip WARMUP, RECOVERY and untyped entries', () => {
      const stream = [100, 110, 90, 100, 110, 90, 100, 110, 90]

      const intervals: StabilityInterval[] = [
        { type: 'WARMUP', start_index: 0, end_index: 2 },
        { type: 'RECOVERY', start_index: 3, end_index: 5 },
        // No `type` at all — `type` is optional on StabilityInterval, and an
        // entry without one is not WORK/STEADY, so it must not be measured.
        { start_index: 6, end_index: 8 }
      ]

      expect(calculateStabilityMetrics(stream, intervals)!.intervalStability).toEqual([])
    })

    it('should accept a full detected Interval without widening the parameter type', () => {
      // Structural compatibility check: the real `Interval` shape from
      // `interval-detection.ts` carries many more fields, and its `type` is a
      // string union. It must still satisfy `StabilityInterval` so the eight
      // existing call sites compile untouched.
      const detected: Interval = {
        type: 'WORK',
        start_index: 0,
        end_index: 2,
        start_time: 0,
        end_time: 2,
        duration: 3,
        avg_power: 100
      }

      const result = calculateStabilityMetrics([100, 100, 100], [detected])
      expect(result!.intervalStability).toHaveLength(1)
      expect(result!.intervalStability[0].cov).toBe(0)
    })

    // Checked by `pnpm typecheck` (CW-523). The directives fail it if the type turns loose.
    it('should only accept known types and intervals with a start and an end', () => {
      // @ts-expect-error -- start_index is required
      const noStart: StabilityInterval = { type: 'WORK', end_index: 2 }
      // @ts-expect-error -- end_index is required
      const noEnd: StabilityInterval = { type: 'WORK', start_index: 0 }
      // @ts-expect-error -- a misspelled type would never be measured
      const typo: StabilityInterval = { type: 'WORKK', start_index: 0, end_index: 2 }
      expect([noStart, noEnd, typo]).toHaveLength(3)
    })
  })

  describe('calculateWPrimeBalance', () => {
    it('should drain when power > FTP', () => {
      const ftp = 200
      const wPrime = 20000
      const power = [300, 300] // 100W above FTP
      const time = [0, 10] // 10 seconds duration
      // Drain = (300-200) * 10 = 1000J
      // New W' = 19000

      const result = calculateWPrimeBalance(power, time, ftp, wPrime)

      // index 0: time delta defaults to 1s? No, logic says dt = i > 0 ? t[i]-t[i-1] : 1
      // i=0: dt=1. Drain = 100*1 = 100. W'=19900
      // i=1: dt=10. Drain = 100*10 = 1000. W'=18900

      expect(result.wPrimeBalance[0]).toBe(19900)
      expect(result.wPrimeBalance[1]).toBe(18900)
      expect(result.minWPrimeBalance).toBe(18900)
    })

    it('should recharge when power < FTP', () => {
      const ftp = 200
      const wPrime = 20000
      const power = [100] // 100W below FTP
      const time = [10] // First point, dt=1s effectively? No, dt=1 for i=0.

      // Start with depleted W'
      // Wait, function assumes start at full W'
      // To test recharge, we need to drain first.

      const powerStream = [300, 100]
      const timeStream = [0, 100] // 100s gap

      // i=0: dt=1. Drain (300-200)*1 = 100. W' = 19900.
      // i=1: dt=100. Recharge.
      // Diff = 100. Tau = 546*exp(-0.01*100) + 316 = 546*0.367 + 316 = 200.3 + 316 = 516.3
      // W' = 20000 - (20000 - 19900) * exp(-100/516.3)
      // W' = 20000 - 100 * exp(-0.19)
      // W' = 20000 - 100 * 0.82
      // W' = 20000 - 82 = 19918 (approx)

      const result = calculateWPrimeBalance(powerStream, timeStream, ftp, wPrime)
      expect(result.wPrimeBalance[1]).toBeGreaterThan(result.wPrimeBalance[0]!)
    })
  })

  describe('recording rate and pauses', () => {
    const every = (step: number, seconds: number) =>
      Array.from({ length: seconds / step + 1 }, (_, i) => i * step)

    it('counts a pause as rest in the anaerobic reserve', () => {
      const result = calculateWPrimeBalance([200, 200, 350, 350], [0, 1, 301, 302], 250, 20000)
      expect(result).toMatchObject({ capacity: 20000, minWPrimeBalance: 19800, maxDepletion: 200 })

      const rested = calculateWPrimeBalance([350, 350, 250], [0, 1, 1001], 250, 20000)
      expect(rested.wPrimeBalance.at(-1)).toBeGreaterThan(19900)
    })

    it('has no depletion below FTP', () => {
      const time = every(1, 600)
      const watts = time.map(() => 150)
      expect(calculateWPrimeBalance(watts, time, 250, 18000).maxDepletion).toBe(0)
    })

    it.each([1, 10])('measures efficiency the same when recorded every %i s', (step) => {
      const time = every(step, 4500)
      const watts = time.map(() => 200)
      const hr = time.map((t) => 120 + t / 150)

      expect(calculateFatigueSensitivity(watts, hr, time)!.decay).toBeCloseTo(16.6, 0)
      const ef = calculateEfficiencyFactorDecay(watts, hr, time)!
      expect(ef.totalDecay).toBeCloseTo(11, 0)
      // Five minutes around the middle, not 50
      expect(ef.efStream[Math.floor(time.length / 2)]).toBeCloseTo(200 / 135, 2)
    })

    it('weights the pedaling quadrants by time', () => {
      const time = [...every(1, 99), ...every(5, 495).map((t) => t + 104)]
      const watts = time.map((_, i) => (i < 100 ? 300 : 100))
      const { distribution } = calculateQuadrantAnalysis(
        watts,
        time.map(() => 100),
        200,
        90,
        time
      )!
      // 100 of 600 seconds, although it is half of the samples
      expect(distribution.q1).toBeGreaterThan(16)
      expect(distribution.q1).toBeLessThan(18)
      expect(distribution.q1 + distribution.q4).toBeCloseTo(100)
    })

    it('leaves the time without a power reading out of the quadrants', () => {
      const result = calculateQuadrantAnalysis([null, null, 300], [90, 90, 90], 200)
      expect(result!.seconds).toEqual({ q1: 1, q2: 0, q3: 0, q4: 0 })
    })
  })

  describe('detectSurgesAndFades', () => {
    it('does not take a pause for a surge', () => {
      expect(detectSurgesAndFades([0, 1, 2, 302, 303], [100, 320, 320, 100, 100], 250)).toEqual([])
    })

    it('leaves the sample that ends the surge out', () => {
      const time = Array.from({ length: 100 }, (_, i) => i)
      const watts = time.map((t) => (t >= 10 && t < 25 ? 320 : 100))
      expect(detectSurgesAndFades(time, watts, 250)).toEqual([
        { start_time: 10, duration: 15, avg_power: 320, max_power: 320, cost_avg_power: 100 }
      ])
    })

    it('averages the 60 seconds after a surge at any recording rate', () => {
      const time = Array.from({ length: 80 }, (_, i) => i * 5)
      const watts = time.map((t) => (t > 0 && t <= 20 ? 320 : t <= 80 ? 100 : 200))
      expect(detectSurgesAndFades(time, watts, 250)[0]).toMatchObject({
        duration: 20,
        cost_avg_power: 100
      })
    })

    it('has no recovery power when the recording ends or pauses', () => {
      const surge = Array<number>(20).fill(320)
      const time = Array.from({ length: 100 }, (_, i) => i)
      expect(detectSurgesAndFades(time.slice(0, 20), surge, 250)[0]!.cost_avg_power).toBeNull()

      const paused = time.map((t) => (t < 40 ? t : t + 300))
      const watts = [...surge, ...Array<number>(80).fill(100)]
      expect(detectSurgesAndFades(paused, watts, 250)[0]!.cost_avg_power).toBeNull()
    })
  })

  describe('calculateEfficiencyFactorDecay', () => {
    it('should return null on mismatch', () => {
      expect(calculateEfficiencyFactorDecay([], [1], [])).toBeNull()
    })

    it('should calculate EF decay', () => {
      const length = 10
      const power = Array(length).fill(200)
      const hr = Array(length).fill(100)
      const time = Array(length).fill(0)

      // First half EF = 2.0
      // Second half: set HR to 200 -> EF = 1.0
      for (let i = 5; i < 10; i++) {
        hr[i] = 200
      }

      const result = calculateEfficiencyFactorDecay(power, hr, time, 2) // Small window

      expect(result).not.toBeNull()
      // First half average roughly 2.0
      // Second half average roughly 1.0
      // With rolling average window=2, the transition point index 5 averages (2.0+1.0)/2 = 1.5
      // Second half values: [1.5, 1.0, 1.0, 1.0, 1.0] -> Avg = 5.5/5 = 1.1
      // Decay = (2.0 - 1.1)/2.0 = 45%
      expect(result!.totalDecay).toBeCloseTo(45, 0)
    })
  })

  describe('calculateQuadrantAnalysis', () => {
    it('should categorize points into quadrants', () => {
      const ftp = 200
      const targetCadence = 90

      const power = [
        300, // Q1 (High P, High C)
        300, // Q2 (High P, Low C)
        100, // Q3 (Low P, Low C)
        100 // Q4 (Low P, High C)
      ]
      const cadence = [
        100, // Q1
        80, // Q2
        80, // Q3
        100 // Q4
      ]

      const result = calculateQuadrantAnalysis(power, cadence, ftp, targetCadence)

      expect(result!.distribution.q1).toBe(25)
      expect(result!.distribution.q2).toBe(25)
      expect(result!.distribution.q3).toBe(25)
      expect(result!.distribution.q4).toBe(25)
    })

    it('should ignore coasting', () => {
      const power = [0, 300]
      const cadence = [0, 100]
      const result = calculateQuadrantAnalysis(power, cadence, 200, 90)

      expect(result!.seconds.q1).toBe(1)
      expect(result!.distribution.q1).toBe(100) // 1 valid point out of 2, 100% of valid
    })
  })
})
