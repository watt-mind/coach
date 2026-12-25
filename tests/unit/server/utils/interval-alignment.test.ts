import { describe, expect, it } from 'vitest'
import {
  buildWorkoutAnalysisFactsV2,
  getActualIntervalsForAnalysis,
  getPlannedWorkIntervalsForAnalysis
} from '../../../../server/utils/workout-analysis-facts'

const FTP = 300
const REFS = { ftp: FTP, lthr: 160, maxHr: 190, thresholdPace: 4 }

const step = (durationSeconds: number, percent: number, extra = {}) => ({
  type: 'Active',
  durationSeconds,
  power: { value: percent, units: '%' },
  ...extra
})
const repeat = (reps: number, ...steps: any[]) => ({ reps, steps })

/** Power that varies like on the road, the same in every run. */
const ride = (parts: Array<[seconds: number, watts: number]>, spread = 0.12) => {
  let seed = 7
  let drift = 0
  const watts = parts.flatMap(([seconds, average]) =>
    Array.from({ length: seconds }, () => {
      seed = (seed * 16807) % 2147483647
      drift = drift * 0.8 + (seed / 2147483647 - 0.5) * spread * 1.5
      return Math.round(average * (1 + drift))
    })
  )
  // What was really held in each effort
  const efforts: number[] = []
  let from = 0
  for (const [seconds, average] of parts) {
    if (average >= 280) {
      const part = watts.slice(from, from + seconds)
      efforts.push(part.reduce((sum, value) => sum + value, 0) / seconds)
    }
    from += seconds
  }
  return {
    efforts,
    id: 'ride',
    title: 'Session',
    type: 'Ride',
    durationSec: watts.length,
    ftp: FTP,
    streams: { time: watts.map((_, index) => index), watts }
  }
}
const times = (reps: number, ...parts: Array<[number, number]>) =>
  Array.from({ length: reps }, () => parts).flat()

/** Largest difference, in watts, between an interval found and the effort really done. */
const largestError = (found: number[], { efforts }: { efforts: number[] }) => {
  expect(found).toHaveLength(efforts.length)
  return Math.max(...found.map((watts, index) => Math.abs(watts - efforts[index]!)))
}

const analyze = (workout: any, steps: any[]) => {
  const plan = { durationSec: workout.durationSec, structuredWorkout: { steps } }
  const work = getActualIntervalsForAnalysis(workout, plan, REFS).filter(
    (interval) => interval.classification === 'work'
  )
  const { adherence, confidence } = buildWorkoutAnalysisFactsV2({
    workout: { deviceName: 'Garmin', ...workout },
    plannedWorkout: plan,
    sportSettings: { ftp: FTP } as any
  })
  return {
    planned: getPlannedWorkIntervalsForAnalysis(plan, REFS).length,
    watts: work.map((interval) => Math.round(interval.avgPower!)),
    adherence,
    confidence
  }
}

describe('interval sessions with more than their main set (CW-1298)', () => {
  it('leaves out a warm-up that gets harder step by step, and the block after it', () => {
    const set = repeat(8, step(30, 120), step(30, 50))
    const steps = [
      step(300, 55),
      step(180, 70),
      step(240, 79),
      step(240, 90),
      step(1500, 60),
      repeat(2, step(15, 115), step(60, 50)),
      step(60, 50),
      set,
      step(240, 50),
      set,
      step(600, 50)
    ]
    const reps = times(8, [30, 365], [30, 150])
    const workout = ride([
      [300, 120],
      [180, 160],
      [240, 180],
      [240, 215],
      [1500, 180],
      ...times(2, [15, 270], [60, 150]),
      [60, 150],
      ...reps,
      [240, 150],
      ...reps,
      [600, 130]
    ])
    expect(analyze(workout, steps).planned).toBe(16)
    expect(largestError(analyze(workout, steps).watts, workout)).toBeLessThan(20)
  })

  it('keeps a hard block that does not belong to a warm-up', () => {
    const set = repeat(5, step(180, 115), step(180, 50))
    const planned = (...before: any[]) =>
      getPlannedWorkIntervalsForAnalysis({ structuredWorkout: { steps: [...before, set] } }, REFS)
        .length
    // Longer than a warm-up step, repeated, or straight from the start
    expect(planned(step(300, 55), step(1200, 90))).toBe(6)
    expect(planned(step(300, 55), step(300, 90), step(300, 50), step(300, 90))).toBe(7)
    expect(planned(step(300, 90))).toBe(6)
    // More than a warm-up
    expect(planned(...[60, 70, 80, 90, 100].map((percent) => step(300, percent)))).toBe(8)
  })

  it('finds intervals that all start a quarter of an hour late', () => {
    // The extra time is missing at the end, so the plan as a whole cannot move
    const steps = [
      step(1200, 60),
      step(3900, 70),
      repeat(4, step(600, 100), step(600, 50)),
      step(3900, 70),
      step(120, 45)
    ]
    const workout = ride([
      [1200, 180],
      [4800, 210],
      ...times(4, [600, 300], [600, 150]),
      [3120, 210]
    ])
    const { watts, adherence } = analyze(workout, steps)
    expect(largestError(watts, workout)).toBeLessThan(6)
    expect(adherence.workIntervalHitRate).toBe(100)
  })

  it('still counts a skipped interval as missed when there is a hard climb much later', () => {
    const workout = ride([
      [900, 150],
      ...times(3, [600, 300], [300, 150]),
      [1100, 150],
      [600, 300],
      [900, 150]
    ])
    const { adherence } = analyze(workout, tens(300))
    expect(adherence).toMatchObject({
      workIntervalHitRate: 75,
      intervalAlignmentUncertain: true
    })
  })

  it('counts a skipped, weak or short first interval as missed when a later effort follows', () => {
    const fives = [step(900, 50), repeat(5, step(300, 106), step(300, 50)), step(900, 50)]
    const later = (gap: number, seconds: number): Array<[number, number]> => [
      [gap, 150],
      [seconds, 318],
      [900, 150]
    ]
    const four = times(4, [300, 318], [300, 150])
    for (const first of [
      [[600, 150]],
      [
        [180, 318],
        [420, 150]
      ]
    ] as Array<[number, number]>[]) {
      const { adherence } = analyze(
        ride([[900, 150], ...first, ...four, ...later(600, 300)]),
        fives
      )
      expect(adherence).toMatchObject({ workIntervalHitRate: 80, intervalAlignmentUncertain: true })
    }
    const three = times(3, [600, 300], [300, 150])
    for (const first of [
      [[600, 240]],
      [[600, 264]],
      [
        [360, 300],
        [240, 150]
      ]
    ] as Array<[number, number]>[]) {
      const workout = ride([[900, 150], ...first, [300, 150], ...three, ...later(300, 600)])
      expect(analyze(workout, tens(300)).adherence).toMatchObject({
        workIntervalHitRate: 75,
        intervalAlignmentUncertain: true
      })
    }
    const weak = ride([[900, 150], ...times(4, [600, 264], [300, 150]), ...later(300, 600)])
    expect(analyze(weak, tens(300)).adherence.workIntervalHitRate).toBe(0)
  })

  it('does not move two sets when the skipped first interval was made up at the end', () => {
    const on = step(480, 100)
    const off = step(120, 60)
    const set = [on, off, on, off, on]
    const steps = [step(900, 60), ...set, step(600, 60), ...set, off, step(600, 60)]
    const [hard, easy]: Array<[number, number]> = [
      [480, 300],
      [120, 180]
    ]
    const workout = ride([
      [1500, 180],
      hard,
      easy,
      hard,
      [600, 180],
      ...[hard, easy, hard, easy, hard],
      [240, 180],
      hard,
      [600, 180]
    ])
    expect(analyze(workout, steps).adherence).toMatchObject({
      intervalAlignmentUncertain: true,
      workIntervalHitRateReliable: false
    })
  })

  it('keeps every interval of a set in which each one is harder', () => {
    const set = (seconds: number[], percents: number[]) =>
      getPlannedWorkIntervalsForAnalysis(
        {
          structuredWorkout: {
            steps: [
              step(300, 60),
              ...percents.flatMap((percent, i) => [
                step(seconds[i] ?? seconds[0]!, percent),
                step(180, 50)
              ])
            ]
          }
        },
        REFS
      ).length
    expect(set([240], [95, 105, 115, 115])).toBe(4)
    expect(set([240], [90, 100, 110, 110])).toBe(4)
    expect(set([180], [95, 105, 115, 115, 115])).toBe(5)
    expect(set([120], [90, 100, 110, 120, 120, 120])).toBe(6)
    expect(set([120, 180, 240, 240, 240], [90, 100, 110, 110, 110])).toBe(5)
  })

  const longRide = [step(3900, 65), repeat(4, step(600, 100), step(300, 50)), step(3900, 65)]

  it('counts only the intervals between long endurance blocks', () => {
    const workout = ride([[3900, 195], ...times(4, [600, 305], [300, 150]), [3900, 195]])
    const result = analyze(workout, longRide)
    expect(result.planned).toBe(4)
    expect(result.adherence.workIntervalHitRate).toBe(100)
    expect(result.adherence.structureMatched).toBe(true)
    expect(largestError(result.watts, workout)).toBeLessThanOrEqual(3)
  })

  it('finds each interval when the first ones started late', () => {
    const workout = ride([
      [4100, 195],
      [600, 305],
      [420, 150],
      [600, 300],
      [180, 150],
      [600, 307],
      [250, 150],
      [600, 308],
      [300, 150],
      [3700, 195]
    ])
    const result = analyze(workout, longRide)
    expect(largestError(result.watts, workout)).toBeLessThanOrEqual(3)
    expect(result.adherence.workIntervalHitRate).toBe(100)
  })

  const thirties = [
    step(600, 60),
    step(300, 75),
    repeat(3, step(60, 100), step(60, 50)),
    step(180, 50),
    repeat(2, repeat(10, step(30, 131), step(30, 50)), step(300, 50)),
    step(600, 50)
  ]

  it('leaves the warm-up and its openers out of a 30/30 session', () => {
    const workout = ride([
      // The athlete skipped the openers
      [1440, 170],
      ...times(10, [30, 400], [30, 150]),
      [300, 150],
      ...times(10, [30, 390], [30, 150]),
      [900, 150]
    ])
    const result = analyze(workout, thirties)
    expect(result.planned).toBe(20)
    expect(result.watts).toHaveLength(20)
    expect(result.adherence.workIntervalHitRate).toBe(100)
  })

  it('does not take provider laps of the openers for intervals', () => {
    const flat = (nodes: any[]): any[] =>
      nodes.flatMap((node) =>
        node.steps ? Array.from({ length: node.reps }, () => flat(node.steps)).flat() : [node]
      )
    const laps = flat(thirties).map((node) => ({
      type: node.power.value >= 100 ? 'WORK' : 'RECOVERY',
      moving_time: node.durationSeconds,
      average_watts: node.power.value * 3,
      intensity: node.power.value
    }))
    const result = analyze(
      {
        id: 'laps',
        type: 'Ride',
        ftp: FTP,
        durationSec: laps.reduce((sum, lap) => sum + lap.moving_time, 0),
        rawJson: { icu_intervals: laps }
      },
      thirties
    )
    expect(result.adherence).toMatchObject({
      workIntervalHitRate: 100,
      recoveryHitRate: 100,
      structureMatched: true,
      executionClassification: 'as_prescribed'
    })
  })

  it('follows a longer break between two sets', () => {
    const workout = ride(
      [
        [1440, 170],
        ...times(10, [30, 400], [30, 150]),
        [540, 140],
        ...times(10, [30, 390], [30, 150]),
        [700, 150]
      ],
      0.06
    )
    const result = analyze(workout, thirties)
    expect(largestError(result.watts, workout)).toBeLessThanOrEqual(12)
    expect(result.adherence.workIntervalHitRate).toBe(100)
  })

  it('still counts the intervals in which the athlete eased off', () => {
    const workout = ride([
      [1440, 170],
      ...times(10, [30, 400], [30, 150]),
      [300, 150],
      ...times(4, [30, 390], [30, 150]),
      ...times(6, [30, 175], [30, 150]),
      [900, 150]
    ])
    const result = analyze(workout, thirties)
    expect(result.adherence.workIntervalHitRate).toBe(70)
    expect(result.adherence.intervalAlignmentUncertain).toBe(false)
  })

  it('says so when the missed intervals may be elsewhere in the recording', () => {
    const steps = [step(900, 50), repeat(4, step(240, 110), step(240, 50)), step(600, 50)]
    const result = analyze(
      // Two intervals at the planned time, and two more at the very end
      ride([
        [900, 150],
        ...times(2, [240, 330], [240, 150]),
        [2400, 150],
        ...times(2, [240, 330], [240, 150])
      ]),
      steps
    )
    expect(result.adherence.workIntervalHitRate).toBeLessThan(100)
    expect(result.adherence).toMatchObject({
      intervalAlignmentUncertain: true,
      workIntervalHitRateReliable: false
    })
    expect(result.adherence.adherenceReason).toContain('uncertain')
  })

  const tens = (rest: number) => [
    step(900, 50),
    repeat(4, step(600, 100), step(rest, 50)),
    step(900, 50)
  ]

  it('does not count intervals that were cut short or skipped', () => {
    for (const seconds of [330, 420]) {
      const short = ride([
        [900, 150],
        ...times(4, [seconds, 300], [900 - seconds, 150]),
        [900, 150]
      ])
      expect(analyze(short, tens(300)).adherence.workIntervalHitRate).toBe(0)
    }
    const skipped = ride([[900, 150], ...times(3, [600, 300], [60, 150]), [1560, 150]])
    expect(analyze(skipped, tens(60)).adherence.workIntervalHitRate).toBe(75)
  })

  it('keeps soft recoveries out of the intervals', () => {
    for (const watts of [20, 60, 90]) {
      const workout = ride([[900, 150], ...times(4, [600, 300], [300, watts]), [900, 150]])
      const result = analyze(workout, tens(300))
      expect(largestError(result.watts, workout)).toBeLessThanOrEqual(3)
      expect(result.adherence.workIntervalHitRate).toBe(100)
    }
  })

  it('is uncertain about an interval that a recording gap pushed out of the plan', () => {
    const workout = ride([[900, 150], ...times(4, [600, 304], [300, 150]), [900, 150]])
    workout.streams.time = workout.streams.time.map((t) => (t < 1650 ? t : t + 1800))
    const { adherence } = analyze(workout, tens(300))
    expect(adherence.workIntervalHitRate === 100 || adherence.intervalAlignmentUncertain).toBe(true)
  })

  it('keeps hard steps that are a set or a block of their own', () => {
    const count = (...steps: any[]) =>
      getPlannedWorkIntervalsForAnalysis({ structuredWorkout: { steps } }, REFS).length
    const easy = step(120, 40)
    // Sprints before threshold work, over a pyramid, and tempo before harder repeats
    expect(count(repeat(8, step(20, 160), easy), repeat(3, step(720, 95), easy))).toBe(11)
    expect(
      count(...[60, 120, 180, 240, 180, 120, 60].flatMap((seconds) => [step(seconds, 110), easy]))
    ).toBe(7)
    expect(count(step(1200, 88), easy, repeat(5, step(180, 115), easy))).toBe(6)
    // Harder repeats before the longer ones, and mixed sets
    expect(count(repeat(3, step(180, 120), easy), repeat(3, step(900, 90), easy))).toBe(6)
    expect(count(repeat(5, step(120, 120), easy), repeat(4, step(600, 95), easy))).toBe(9)
    expect(count(repeat(4, step(30, 130), step(240, 100), easy))).toBe(8)
    expect(count(repeat(3, repeat(4, step(60, 105), step(120, 92)), easy))).toBe(24)
    expect(count(repeat(3, step(60, 110), easy, step(120, 110), easy, step(180, 110), easy))).toBe(
      9
    )
    // Tempo after the main set
    expect(count(repeat(5, step(180, 115), easy), repeat(3, step(1200, 78), easy))).toBe(8)
  })
})
