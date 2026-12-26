import { describe, it, expect } from 'vitest'
import {
  calculateLapSplits,
  calculatePaceVariability,
  calculateTimeInPaceZones,
  analyzePacingStrategy,
  detectSurges,
  calculateAveragePace,
  formatPace,
  lapSplitsForAthlete
} from './pacing'

describe('Pacing Utils', () => {
  describe('calculateLapSplits', () => {
    it('calculates 1km splits correctly for constant pace', () => {
      // Mock data: 3km at constant 4:00/km (240s/km) = 4.167 m/s
      // Time points every 100m approx (24s)
      const timeData: number[] = []
      const distanceData: number[] = []

      for (let i = 0; i <= 30; i++) {
        timeData.push(i * 24)
        distanceData.push(i * 100)
      }

      const splits = calculateLapSplits(timeData, distanceData, 1000)

      expect(splits).toHaveLength(3)

      // Check first split
      expect(splits[0]!.lap).toBe(1)
      expect(splits[0]!.distance).toBe(1000)
      expect(splits[0]!.time).toBe(240) // 4:00
      expect(splits[0]!.pace).toBe('4:00/km')

      // Check last split
      expect(splits[2]!.lap).toBe(3)
      expect(splits[2]!.distance).toBe(1000)
      expect(splits[2]!.time).toBe(240)
    })

    it('handles partial final lap', () => {
      // Mock data: 1.5km at constant pace
      const timeData: number[] = []
      const distanceData: number[] = []

      for (let i = 0; i <= 15; i++) {
        timeData.push(i * 24)
        distanceData.push(i * 100)
      }

      const splits = calculateLapSplits(timeData, distanceData, 1000)

      expect(splits).toHaveLength(2)

      // Full lap
      expect(splits[0]!.distance).toBe(1000)
      expect(splits[0]!.time).toBe(240)

      // Partial lap
      expect(splits[1]!.lap).toBe(2)
      expect(splits[1]!.distance).toBe(500)
      expect(splits[1]!.time).toBe(120)
      expect(splits[1]!.pace).toBe('4:00/km')
    })

    it('ignores very short remaining distance (<100m)', () => {
      const timeData: number[] = []
      const distanceData: number[] = []

      // 1050 meters
      for (let i = 0; i <= 10; i++) {
        // up to 1000m
        timeData.push(i * 24)
        distanceData.push(i * 100)
      }
      // Add one point at 1050m
      timeData.push(240 + 12)
      distanceData.push(1050)

      const splits = calculateLapSplits(timeData, distanceData, 1000)

      expect(splits).toHaveLength(1) // Should ignore the 50m lap
      expect(splits[0]!.distance).toBe(1000)
    })
  })

  describe('lapSplitsForAthlete', () => {
    const time = [0, 300, 630]
    const distance = [0, 1000, 2000]
    const stored = calculateLapSplits(time, distance)

    it('leaves the stored km splits of a Kilometers athlete unchanged', () => {
      const streams = { time, distance, lapSplits: stored }
      expect(lapSplitsForAthlete(streams, 'Kilometers')).toEqual(stored)
      expect(lapSplitsForAthlete(streams, null)).toEqual(stored)
      expect(lapSplitsForAthlete({ lapSplits: null }, 'Miles')).toBeNull()
    })

    it('cuts the splits of a Miles athlete per mile', () => {
      const seconds = Array.from({ length: 1201 }, (_, index) => index)
      const meters = seconds.map((second) => second * 4)
      const splits: any[] = lapSplitsForAthlete(
        { time: seconds, distance: meters, lapSplits: calculateLapSplits(seconds, meters) },
        'Miles'
      )

      expect(splits[0].distance).toBeGreaterThan(1600)
      expect(splits[0].distance).toBeLessThan(1620)
      expect(splits[0].pace).toMatch(/^6:4\d\/mi$/)
      expect(splits[0].paceSeconds).toBeCloseTo(250, 0)
    })

    it('writes paces per mile when there is no distance stream to cut', () => {
      const splits: any[] = lapSplitsForAthlete({ lapSplits: stored }, 'Miles')
      expect(splits.map((split) => split.pace)).toEqual(['8:03/mi', '8:51/mi'])
      expect(splits.map((split) => split.paceSeconds)).toEqual([300, 330])
    })
  })

  it('writes a constant 9:00 per mile as such', () => {
    const time = Array.from({ length: 2701 }, (_, second) => second)
    const distance = time.map((second) => (second * 1609.344) / 540)
    const splits: any[] = lapSplitsForAthlete({ lapSplits: [{}], time, distance }, 'Miles')
    expect(splits.length).toBeGreaterThanOrEqual(4)
    expect(new Set(splits.slice(0, 4).map((split) => split.pace))).toEqual(new Set(['9:00/mi']))
  })

  it('leaves the pauses out of mile splits too', () => {
    const active = Array.from({ length: 1201 }, (_, i) => i)
    const distance = active.map((second) => second * 3)
    // A pause of ten minutes after 200 seconds
    const time = active.map((second) => (second > 200 ? second + 600 : second))
    const lapSplits = calculateLapSplits(time, distance, 1000, active)

    const splits: any[] = lapSplitsForAthlete({ time, distance, lapSplits }, 'Miles')

    expect(splits.map((split) => split.paceSeconds)).toEqual([333, 333, 333])
    expect(splits[0]).toMatchObject({ time: 537, endTime: 1137 })
  })

  it('never writes 60 seconds in a pace', () => {
    expect(calculateLapSplits([0, 299.7], [0, 1000])[0]!.pace).toBe('5:00/km')
    expect(formatPace(4.995)).toBe('5:00/km')
  })

  describe('calculatePaceVariability', () => {
    it('returns 0 for constant velocity', () => {
      const velocity = [3.0, 3.0, 3.0, 3.0, 3.0]
      expect(calculatePaceVariability(velocity)).toBe(0)
    })

    it('calculates standard deviation correctly', () => {
      // 2, 4, 4, 4, 5, 5, 7, 9
      // Mean = 5
      // Variances: 9, 1, 1, 1, 0, 0, 4, 16
      // Sum = 32, Count = 8, Variance = 4
      // StdDev = 2
      const velocity = [2, 4, 4, 4, 5, 5, 7, 9]
      expect(calculatePaceVariability(velocity)).toBeCloseTo(2)
    })

    it('filters out stopped time (<0.5m/s)', () => {
      const velocity = [3.0, 0.1, 0.0, 3.0]
      // Should treat as [3.0, 3.0] -> variability 0
      expect(calculatePaceVariability(velocity)).toBe(0)
    })
  })

  describe('analyzePacingStrategy', () => {
    it('identifies even pacing', () => {
      const splits = [
        { paceSeconds: 240 }, // 4:00
        { paceSeconds: 242 },
        { paceSeconds: 238 },
        { paceSeconds: 240 }
      ]

      const result = analyzePacingStrategy(splits)
      expect(result.strategy).toBe('even')
      expect(result.evenness).toBeGreaterThan(90)
    })

    it('identifies positive split (slowing down)', () => {
      const splits = [
        { paceSeconds: 240 }, // 4:00
        { paceSeconds: 250 },
        { paceSeconds: 260 },
        { paceSeconds: 270 } // 4:30
      ]

      const result = analyzePacingStrategy(splits)
      expect(result.strategy).toBe('positive_split')
      expect(result.firstHalfPace!).toBeLessThan(result.secondHalfPace!)
    })

    it('identifies negative split (speeding up)', () => {
      const splits = [
        { paceSeconds: 270 },
        { paceSeconds: 260 },
        { paceSeconds: 250 },
        { paceSeconds: 240 }
      ]

      const result = analyzePacingStrategy(splits)
      expect(result.strategy).toBe('negative_split')
      expect(result.firstHalfPace!).toBeGreaterThan(result.secondHalfPace!)
    })
  })

  describe('analyzePacingStrategy halves by distance', () => {
    it('splits the middle kilometre of an odd number of splits', () => {
      const splits = calculateLapSplits([0, 300, 630, 930], [0, 1000, 2000, 3000])

      expect(analyzePacingStrategy(splits)).toMatchObject({
        strategy: 'even',
        firstHalfPace: 310,
        secondHalfPace: 310,
        paceDifference: 0
      })
    })

    it('has usable halves after a gap in the recording that ends in a stop', () => {
      const splits = calculateLapSplits([0, 900, 960, 1260, 1560], [0, 3000, 3000, 4000, 5000])

      expect(splits.map(({ lap, distance }) => [lap, distance])).toEqual([
        [1, 3000],
        [4, 1000],
        [5, 1000]
      ])
      expect(analyzePacingStrategy(splits)).toMatchObject({
        firstHalfPace: 300,
        secondHalfPace: 324
      })
    })

    it('weighs a partial final split by its distance', () => {
      const splits = [
        { distance: 1000, paceSeconds: 300 },
        { distance: 1000, paceSeconds: 300 },
        { distance: 200, paceSeconds: 420 }
      ]

      // 1100 m per half: 300s for all of the first, 900 m at 300 and 200 m at 420 for the second
      expect(analyzePacingStrategy(splits)).toMatchObject({
        firstHalfPace: 300,
        secondHalfPace: 322
      })
    })
  })

  // CW-436: the pacing card reads this function, so the session-shape gate CW-389
  // applied to the AI prompt has to bite here too, or the two surfaces contradict
  // each other on the same page.
  describe('a rest of the distance that is too short for a lap', () => {
    it('counts in the halves and leaves the laps as they are', () => {
      const splits = calculateLapSplits([0, 300, 600, 660], [0, 1000, 2000, 2100])

      expect(splits.map((split) => split.distance)).toEqual([1000, 1000])
      expect(analyzePacingStrategy(splits)).toMatchObject({
        strategy: 'positive_split',
        firstHalfPace: 300,
        secondHalfPace: 329
      })
    })

    it('is ignored when it is standing with the watch running', () => {
      const splits = calculateLapSplits([0, 300, 600, 720], [0, 1000, 2000, 2003])

      expect(analyzePacingStrategy(splits)).toMatchObject({ strategy: 'even' })
    })
  })

  describe('analyzePacingStrategy split-verdict gate', () => {
    const withSteadiness = (sessionSteadiness: string) =>
      ({ guardrails: { archetype: { sessionSteadiness, primaryArchetype: 'endurance' } } }) as any

    // A textbook positive split, so any surviving verdict would be unmistakable.
    const SLOWING_SPLITS = [
      { paceSeconds: 240 },
      { paceSeconds: 250 },
      { paceSeconds: 260 },
      { paceSeconds: 270 }
    ]

    it.each(['intervalled', 'stochastic'])(
      'withholds the verdict for a %s session and explains why',
      (steadiness) => {
        const result = analyzePacingStrategy(SLOWING_SPLITS, withSteadiness(steadiness))

        expect(result.verdictApplicable).toBe(false)
        expect(result.strategy).toBe('not_graded')
        // No "you slowed down" narrative anywhere in the payload.
        expect(result.strategy).not.toBe('positive_split')
        expect(result.description).not.toMatch(/slowed down/i)
        // Nor the numbers the narrative is drawn from, nor the evenness grade.
        expect(result.firstHalfPace).toBeUndefined()
        expect(result.secondHalfPace).toBeUndefined()
        expect(result.paceDifference).toBeUndefined()
        expect(result.evenness).toBeUndefined()
        // The athlete gets a plain-language explanation, not a silent gap.
        expect(result.description.length).toBeGreaterThan(0)
        expect(result.verdictWithheldReason).toContain(`session steadiness is ${steadiness}`)
      }
    )

    it.each(['steady', 'rolling'])(
      'leaves a %s session byte-identical to the ungated result',
      (steadiness) => {
        const gated = analyzePacingStrategy(SLOWING_SPLITS, withSteadiness(steadiness))
        const ungated = analyzePacingStrategy(SLOWING_SPLITS)

        expect(gated).toEqual(ungated)
        expect(gated.verdictApplicable).toBe(true)
        expect(gated.verdictWithheldReason).toBeNull()
        expect(gated.strategy).toBe('positive_split')
        expect(gated.description).toBe('Started fast and slowed down (positive split)')
        expect(gated.firstHalfPace).toBe(245)
        expect(gated.secondHalfPace).toBe(265)
        expect(gated.paceDifference).toBe(20)
      }
    )

    it('keeps ingestion-time callers (no facts available) on the graded path', () => {
      const result = analyzePacingStrategy(SLOWING_SPLITS, undefined)

      expect(result.verdictApplicable).toBe(true)
      expect(result.strategy).toBe('positive_split')
      expect(result.evenness).toBeGreaterThan(0)
    })

    it('reports insufficient data before it reports a withheld verdict', () => {
      const result = analyzePacingStrategy([{ paceSeconds: 240 }], withSteadiness('intervalled'))

      expect(result.strategy).toBe('insufficient_data')
      expect(result.verdictApplicable).toBe(false)
    })
  })

  describe('formatPace', () => {
    it('formats 4:30/km correctly', () => {
      // 4.5 minutes = 4:30
      expect(formatPace(4.5)).toBe('4:30/km')
    })

    it('formats exact minutes correctly', () => {
      expect(formatPace(4.0)).toBe('4:00/km')
    })

    it('handles N/A', () => {
      expect(formatPace(0)).toBe('N/A')
      expect(formatPace(null)).toBe('N/A')
    })
  })

  describe('calculateTimeInPaceZones', () => {
    it('calculates zone distribution correctly', () => {
      const zones = [
        { name: 'Easy', min: 0, max: 3.0 },
        { name: 'Fast', min: 3.1, max: 10.0 }
      ]

      const velocityData = [0, 2.5, 2.5, 4.0, 4.0] // 0 is stop, skipped
      // Time points (1s intervals)
      const timeData = [0, 1, 2, 3, 4]

      // T0-T1: Vel 2.5 (Easy) -> 1s
      // T1-T2: Vel 2.5 (Easy) -> 1s
      // T2-T3: Vel 4.0 (Fast) -> 1s
      // T3-T4: Vel 4.0 (Fast) -> 1s

      const result = calculateTimeInPaceZones(velocityData, timeData, zones)

      expect(result[0]!.zone).toBe('Easy')
      expect(result[0]!.timeInZone).toBe(2)
      expect(result[0]!.percentage).toBe(50)

      expect(result[1]!.zone).toBe('Fast')
      expect(result[1]!.timeInZone).toBe(2)
      expect(result[1]!.percentage).toBe(50)
    })
  })

  describe('detectSurges', () => {
    it('detects a surge', () => {
      // Constant 3.0 then jump to 4.5
      // Need enough points because loop runs from 10 to length-10
      const velocity = Array(50).fill(3.0)
      velocity[25] = 4.5
      const time = velocity.map((_, i) => i)

      const surges = detectSurges(velocity, time, 1.0)

      expect(surges.length).toBeGreaterThan(0)
      expect(surges[0]!.increase).toBeGreaterThan(1.0)
    })

    it('does not count the end of a speed gap as a surge', () => {
      const velocity = Array(50).fill(3.0)
      velocity.fill(0, 15, 25)

      expect(
        detectSurges(
          velocity,
          velocity.map((_, i) => i),
          1.0
        )
      ).toEqual([])
    })
  })
})

it('does not grade splits without a distance or finite pace', () => {
  expect(
    analyzePacingStrategy([
      { distance: 0, paceSeconds: 0 },
      { distance: 1, paceSeconds: Infinity }
    ]).strategy
  ).toBe('insufficient_data')
})
