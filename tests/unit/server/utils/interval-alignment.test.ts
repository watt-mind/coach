import { describe, expect, it } from 'vitest'
import {
  buildWorkoutAnalysisFactsV2,
  buildDetectedIntervalCandidate,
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

  it('finds intervals that start late in a recording with a long stop', () => {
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
    // Half an hour at a café, between the second and the third one
    workout.streams.time = workout.streams.time.map((t) => (t < 8100 ? t : t + 1800))
    const { watts, adherence } = analyze(workout, steps)
    expect(largestError(watts, workout)).toBeLessThan(6)
    expect(adherence.workIntervalHitRate).toBe(100)
  })

  it('finds the second set after a break that was much longer than planned', () => {
    const set = repeat(4, step(300, 106), step(300, 50))
    const steps = [step(900, 50), set, step(600, 50), set, step(900, 50)]
    const reps = times(4, [300, 318], [300, 150])
    const late = (seconds: number, second: Array<[number, number]>) =>
      ride([[900, 150], ...reps, [600 + seconds, 150], ...second, [900, 150]])

    const all = late(900, reps)
    expect(largestError(analyze(all, steps).watts, all)).toBeLessThan(6)
    expect(analyze(all, steps).adherence.workIntervalHitRate).toBe(100)

    const skipped = late(700, [...reps.slice(0, 2), [600, 150], ...reps.slice(4)])
    expect(largestError(analyze(skipped, steps).watts, skipped)).toBeLessThan(6)
    expect(analyze(skipped, steps).adherence.workIntervalHitRate).toBe(87.5)

    // With only two intervals left in the second set
    const long = repeat(3, step(600, 100), step(300, 50))
    const tensDone = times(3, [600, 300], [300, 150])
    const two = ride([
      [900, 150],
      ...tensDone,
      [1500, 150],
      ...tensDone.slice(0, 2),
      [900, 150],
      ...tensDone.slice(4),
      [900, 150]
    ])
    const plan = [step(900, 50), long, step(600, 50), long, step(900, 50)]
    expect(largestError(analyze(two, plan).watts, two)).toBeLessThan(6)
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

  describe('a last interval that was stopped early (CW-1584)', () => {
    const block = [step(900, 50), repeat(5, step(180, 116), step(180, 50)), step(600, 100)]
    const ridden = (...last: Array<[number, number]>) =>
      ride([[900, 150], ...times(5, [180, 348], [180, 150]), ...last])

    it.each([
      ['with a cooldown in the plan', [...block, step(600, 45)], 720],
      ['at the end of the plan', block, 120],
      ['at the end of the plan, with ten easy minutes', block, 600]
    ])('counts what was done of it, %s', (_name, steps, easySeconds) => {
      const workout = ridden([480, 294], [easySeconds, 145])
      const { watts, adherence } = analyze(workout, steps)
      expect(largestError(watts, workout)).toBeLessThanOrEqual(3)
      expect(adherence.workIntervalHitRate).toBe(100)
      expect(adherence.executionClassification).toBe('as_prescribed')

      const intervals = buildDetectedIntervalCandidate(
        workout,
        { structuredWorkout: { steps } },
        REFS
      ).intervals
      const last = intervals.findLastIndex(({ type }) => type === 'WORK')
      expect(Math.abs(intervals[last]!.duration - 480)).toBeLessThanOrEqual(5)
      expect(intervals).toHaveLength(last + 2)
      expect(intervals[last + 1]!.start_index).toBe(intervals[last]!.end_index + 1)
      expect(intervals[last + 1]!.end_index).toBe(workout.durationSec - 1)
    })

    it('still counts it as missed when it was too short or too weak', () => {
      const steps = [...block, step(600, 45)]
      for (const last of [
        [
          [330, 300],
          [870, 145]
        ],
        [
          [480, 240],
          [720, 145]
        ],
        // Got weaker, but went on
        [
          [450, 280],
          [150, 215],
          [600, 145]
        ]
      ] as Array<Array<[number, number]>>) {
        expect(analyze(ridden(...last), steps).adherence.workIntervalHitRate).toBe(83.3)
      }
    })

    it('keeps an interval whole that only got weaker, and a ramp down', () => {
      const lengthOf = (workout: any, ...last: any[]) => {
        const plan = { structuredWorkout: { steps: [...block.slice(0, 2), ...last] } }
        const { intervals } = buildDetectedIntervalCandidate(workout, plan, REFS)
        return intervals.findLast(({ type }) => type === 'WORK')!.duration
      }
      const intervals = times(5, [180, 348], [180, 150])
      const faded = ride([[900, 150], ...intervals, [450, 290], [150, 200], [600, 145]], 0)
      expect(Math.abs(lengthOf(faded, step(600, 100), step(600, 45)) - 600)).toBeLessThanOrEqual(5)

      const down = Array.from({ length: 90 }, (_, i): [number, number] => [10, 345 - i * 1.7])
      const ramp = { ...step(900, 85), power: { range: { start: 1.15, end: 0.65 }, ramp: true } }
      const ramped = ride([[900, 150], ...intervals, ...down, [600, 130]], 0)
      expect(Math.abs(lengthOf(ramped, ramp, step(600, 45)) - 900)).toBeLessThanOrEqual(15)
    })

    it('keeps an interval with a short stop before its end whole', () => {
      const workout = ridden([460, 300], [60, 100], [80, 300], [600, 145])
      const { intervals } = buildDetectedIntervalCandidate(
        workout,
        { structuredWorkout: { steps: [...block, step(600, 45)] } },
        REFS
      )
      const last = intervals.findLast(({ type }) => type === 'WORK')!
      expect(Math.abs(last.duration - 600)).toBeLessThanOrEqual(5)
    })
  })

  describe('a plan that ends with its last interval (CW-1589)', () => {
    const steps = [step(900, 50), repeat(5, step(180, 116), step(180, 50)), step(600, 100)]
    const intervals = times(5, [180, 348], [180, 150])

    it.each(['durationSec', 'elapsed_time'])(
      'finds the last effort stored with %s before the ride home',
      (key) => {
        const workout = ride([[900, 150], ...intervals, [600, 294], [600, 145]])
        const { durationSeconds, ...last } = step(600, 100)
        const plan = {
          structuredWorkout: { steps: [...steps.slice(0, -1), { ...last, [key]: durationSeconds }] }
        }
        const result = buildDetectedIntervalCandidate(workout, plan, REFS)
        const effort = result.intervals.findLast(({ type }) => type === 'WORK')
        expect(effort?.planned_step_id).toBe('step-11')
        expect(effort?.avg_power).toBeCloseTo(294, -1)
      }
    )

    it.each([
      [600, 5, 145],
      [600, 5, 200],
      [600, 60, 200],
      [480, 15, 145],
      [480, 60, 145]
    ])('finds %i seconds of it before %i minutes at %i W', (seconds, minutes, watts) => {
      const workout = ride([[900, 150], ...intervals, [seconds, 294], [minutes * 60, watts]])
      const { watts: found, adherence } = analyze(workout, steps)
      expect(largestError(found, workout)).toBeLessThanOrEqual(4)
      expect(adherence.workIntervalHitRate).toBe(100)
      expect(adherence.structureMatched).toBe(true)
    })

    it('keeps the last interval of a set with longer rests than planned', () => {
      const hard = step(120, 110)
      const plan = [step(900, 50), repeat(4, hard, step(120, 50)), hard]
      const workout = ride([[900, 150], ...times(4, [120, 330], [300, 150]), [120, 330]])
      expect(analyze(workout, plan).adherence).toMatchObject({
        workIntervalHitRate: 100,
        executionClassification: 'as_prescribed'
      })
    })

    it.each([
      ['steady', [[4800, 225]]],
      ['hilly', times(5, [600, 270], [420, 175])],
      ['fading', [260, 250, 240, 220, 200, 185, 170].map((watts) => [700, watts])]
    ] as Array<[string, Array<[number, number]>]>)(
      'leaves a %s ride whole that went on for longer',
      (_name, main) => {
        const workout = ride([[600, 120], ...main])
        const { intervals: found } = buildDetectedIntervalCandidate(
          workout,
          { structuredWorkout: { steps: [step(600, 50, { type: 'Warmup' }), step(3000, 76)] } },
          REFS
        )
        expect(found.map(({ type }) => type)).toEqual(['WARMUP', 'WORK'])
        expect(found[1]!.duration).toBeGreaterThan(4700)
      }
    )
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

describe('pauses, short efforts and skipped intervals (CW-1329)', () => {
  const minutes = (rest: number) => [
    step(120, 40),
    repeat(2, step(60, 120), step(rest, 40)),
    step(60, 120),
    step(120, 40)
  ]
  const steady = (parts: Array<[seconds: number, watts: number]>) => ride(parts, 0)
  const detect = (workout: any, steps: any[]) =>
    buildDetectedIntervalCandidate(workout, { structuredWorkout: { steps } }, REFS).intervals
  const work = (workout: any, steps: any[]) =>
    detect(workout, steps)
      .filter(({ type }) => type === 'WORK')
      .map(({ start_index, end_index, avg_power }) => [
        start_index,
        end_index,
        Math.round(avg_power!)
      ])
  const pauseAt = (workout: any, second: number, seconds: number) => {
    workout.streams.time = workout.streams.time.map((t: number) => (t < second ? t : t + seconds))
    return workout
  }

  it('finds the same intervals with and without a recording pause', () => {
    const parts: Array<[number, number]> = [
      [120, 120],
      [60, 360],
      [60, 120],
      [60, 360],
      [60, 120],
      [60, 360],
      [120, 120]
    ]
    const expected = [
      [120, 179, 360],
      [240, 299, 360],
      [360, 419, 360]
    ]
    expect(work(steady(parts), minutes(60))).toEqual(expected)
    for (const second of [60, 240, 270]) {
      const paused = pauseAt(steady(parts), second, 900)
      const intervals = detect(paused, minutes(60))
      expect(work(paused, minutes(60))).toEqual(expected)
      expect(intervals.map(({ duration }) => duration)).toEqual([119, 59, 59, 59, 59, 59, 119])
      expect(analyze(paused, minutes(60)).adherence.workIntervalHitRate).toBe(100)
    }
  })

  it('still finds the efforts when the recording was paused for each recovery', () => {
    const workout = steady([[900, 150], ...times(6, [180, 345]), [900, 150]])
    let shift = 0
    workout.streams.time = workout.streams.time.map((t) => {
      if (t > 900 && t <= 1980 && t % 180 === 0) shift += 90
      return t + shift
    })
    const result = analyze(workout, [
      step(900, 50),
      repeat(6, step(180, 115), step(90, 50)),
      step(900, 50)
    ])
    expect(result.watts).toEqual([345, 345, 345, 345, 345, 345])
    expect(result.adherence.workIntervalHitRate).toBe(100)
  })

  it.each([10, 15, 20, 25])('finds sprints of %i seconds exactly', (seconds) => {
    const steps = [step(900, 50), repeat(6, step(seconds, 140), step(120, 45)), step(900, 50)]
    // Once as planned, once started a little late with longer recoveries
    for (const [warmup, rest] of [
      [900, 120],
      [960, 125]
    ] as const) {
      const workout = steady([[warmup, 150], ...times(6, [seconds, 420], [rest, 130]), [900, 150]])
      const expected = Array.from({ length: 6 }, (_, index) => {
        const start = warmup + index * (seconds + rest)
        return [start, start + seconds - 1, 420]
      })
      expect(work(workout, steps)).toEqual(expected)
      expect(analyze(workout, steps).adherence).toMatchObject({
        workIntervalHitRate: 100,
        structureMatched: true
      })
    }
  })

  it('leaves out an interval that was skipped, and counts it as missed', () => {
    for (const easy of [120, 180]) {
      const workout = steady([
        [120, 120],
        [60, 360],
        [easy, 120],
        [60, 360],
        [120, 120]
      ])
      expect(work(workout, minutes(60))).toEqual([
        [120, 179, 360],
        [180 + easy, 239 + easy, 360]
      ])
      // Every second of the recording still belongs to one step
      const intervals = detect(workout, minutes(60))
      intervals.slice(1).forEach(({ start_index }, index) => {
        expect(start_index).toBe(intervals[index]!.end_index + 1)
      })
      expect(analyze(workout, minutes(60)).adherence).toMatchObject({
        workIntervalHitRate: 66.7,
        structureMatched: true,
        executionClassification: 'shortened'
      })
    }
  })

  it('compares the intervals after a skipped one with their own targets', () => {
    const steps = [
      step(900, 50),
      step(300, 90),
      step(200, 50),
      step(300, 100),
      step(200, 50),
      step(300, 110),
      step(900, 50)
    ]
    const workout = steady([
      [900, 150],
      [300, 270],
      [600, 150],
      [300, 330],
      [900, 150]
    ])
    expect(work(workout, steps)).toEqual([
      [900, 1199, 270],
      [1800, 2099, 330]
    ])
    expect(analyze(workout, steps).adherence).toMatchObject({
      workIntervalHitRate: 66.7,
      targetUndershootPct: null
    })
  })

  it('moves no effort into a recovery when the steps before it have other lengths', () => {
    const steps = [
      step(600, 50),
      step(300, 90),
      step(120, 50),
      step(180, 105),
      step(180, 50),
      step(60, 120),
      step(240, 50),
      step(480, 95),
      step(600, 45)
    ]
    const workout = steady([
      [600, 150],
      [300, 270],
      [300, 150],
      [60, 360],
      [240, 150],
      [480, 285],
      [600, 135]
    ])
    expect(work(workout, steps)).toEqual([
      [600, 899, 270],
      [1200, 1259, 360],
      [1500, 1979, 285]
    ])
  })

  it('keeps an interval that was done weaker or shorter than planned', () => {
    const steps = [step(900, 50), repeat(4, step(600, 100), step(300, 50)), step(900, 50)]
    const third: Array<Array<[number, number]>> = [
      [[600, 240]],
      [[600, 180]],
      [
        [300, 300],
        [300, 150]
      ],
      [
        [60, 300],
        [540, 150]
      ]
    ]
    for (const parts of third) {
      const workout = ride([
        [900, 150],
        ...times(2, [600, 300], [300, 150]),
        ...parts,
        [300, 150],
        [600, 300],
        [1200, 150]
      ])
      expect(work(workout, steps)).toHaveLength(4)
      expect(analyze(workout, steps).adherence.workIntervalHitRate).toBe(75)
    }
  })

  it.each([
    ['Ride', 'watts'],
    ['Run', 'velocity'],
    ['Swim', 'velocity']
  ])('uses the heart rate of a %s when %s has only zeros', (type, stream) => {
    const time = Array.from({ length: 600 }, (_, index) => index)
    const heartrate = time.map((t) => (t >= 200 && t < 400 ? 170 : 105))
    const { metric, intervals } = buildDetectedIntervalCandidate(
      { type, streams: { time, heartrate, [stream]: time.map(() => 0) } },
      undefined,
      REFS
    )
    expect(metric).toBe('heartrate')
    expect(intervals.map((interval) => interval.type)).toEqual(['WARMUP', 'WORK', 'COOLDOWN'])
  })
})

it.each([{ restSeconds: 20 }, { sendoffSeconds: 120 }])(
  'keeps wall rests out of swimming pace for six repeats with %o',
  (rest) => {
    const time = Array.from({ length: 720 }, (_, index) => index)
    const workout = {
      type: 'Swim',
      durationSec: 720,
      streams: { time, velocity: time.map((second) => (second % 120 < 100 ? 1 : 0)) }
    }
    const swim = {
      type: 'Active',
      durationSeconds: 100,
      pace: { value: 1, units: 'm/s' },
      reps: 6,
      ...rest
    }
    const plannedWorkout = { type: 'Swim', durationSec: 720, structuredWorkout: { steps: [swim] } }
    const { adherence } = buildWorkoutAnalysisFactsV2({
      workout,
      plannedWorkout,
      sportSettings: { thresholdPace: 1 } as any
    })
    expect(adherence).toMatchObject({
      workIntervalHitRate: 100,
      recoveryHitRate: null,
      executionClassification: 'as_prescribed'
    })
  }
)

describe('steady blocks, long series of skipped reps and stopped sets (CW-1329)', () => {
  const watts = (durationSeconds: number, value: number, type = 'Active') => ({
    type,
    durationSeconds,
    power: { value, units: 'w' }
  })
  const speed = (durationSeconds: number, value: number, type = 'Active') => ({
    type,
    durationSeconds,
    pace: { value, units: 'm/s' }
  })
  const set = (reps: number, ...steps: any[]) => Array.from({ length: reps }, () => steps).flat()
  const run = (
    steps: any[],
    parts: Array<[number, number]>,
    type = 'Ride',
    plannedSeconds?: number
  ) => {
    const values = parts.flatMap(([seconds, value]) => Array<number>(seconds).fill(value))
    const stream = type === 'Run' ? 'velocity' : 'watts'
    const workout = {
      id: 'workout',
      title: 'Session',
      type,
      durationSec: values.length,
      deviceName: 'Garmin',
      streams: { time: values.map((_, index) => index), [stream]: values }
    }
    const plan = { durationSec: plannedSeconds ?? values.length, structuredWorkout: { steps } }
    const refs = { ...REFS, ftp: 250 }
    return {
      work: buildDetectedIntervalCandidate(workout, plan, refs).intervals.filter(
        (interval) => interval.type === 'WORK'
      ),
      adherence: buildWorkoutAnalysisFactsV2({
        workout,
        plannedWorkout: plan,
        sportSettings: { ftp: 250, thresholdPace: 4 } as any
      }).adherence
    }
  }
  const onTarget = { workIntervalHitRate: 100, executionClassification: 'as_prescribed' }

  it('keeps a steady block ridden on target after a brisk warm-up', () => {
    const { work, adherence } = run(
      [watts(600, 140, 'Warmup'), watts(3600, 170), watts(1200, 230), watts(600, 125, 'Cooldown')],
      [
        [600, 162],
        [3600, 170],
        [1200, 230],
        [600, 125]
      ]
    )
    expect(work.map((interval) => Math.round(interval.avg_power!))).toEqual([170, 230])
    expect(adherence).toMatchObject(onTarget)
  })

  it.each([
    [
      'a steady block after the warm-up',
      [
        [600, 3.0],
        [2400, 3.15],
        [600, 3.8],
        [600, 2.8]
      ],
      [600, 3000]
    ],
    [
      'a progression run',
      [
        [600, 3.05],
        [600, 3.2],
        [600, 3.4],
        [600, 3.8],
        [600, 2.8]
      ],
      [600, 1200, 1800]
    ]
  ] as Array<[string, Array<[number, number]>, number[]]>)(
    'keeps %s of a run done as planned',
    (_name, parts, starts) => {
      const steps = parts.map(([seconds, value], index) =>
        speed(
          seconds,
          value,
          index === 0 ? 'Warmup' : index === parts.length - 1 ? 'Cooldown' : 'Active'
        )
      )
      const { work, adherence } = run(steps, parts, 'Run')
      expect(work.map((interval) => interval.start_index)).toEqual(starts)
      expect(adherence).toMatchObject(onTarget)
    }
  )

  it('leaves out a skipped threshold rep in a session that ends with sprints', () => {
    const { work } = run(
      [
        watts(600, 130, 'Warmup'),
        ...set(3, watts(600, 238), watts(300, 125, 'Rest')),
        ...set(5, watts(30, 375), watts(60, 125, 'Rest')),
        watts(600, 125, 'Cooldown')
      ],
      [
        [600, 130],
        ...set(1, [600, 238], [300, 125]),
        [900, 125],
        ...set(1, [600, 238], [300, 125]),
        ...set(5, [30, 375], [60, 125]),
        [600, 125]
      ]
    )
    expect(work).toHaveLength(7)
  })

  it('keeps an endurance block between two sets with brisk recoveries', () => {
    const reps = set(4, watts(240, 270), watts(180, 130, 'Rest'))
    const ridden = set(4, [240, 270], [180, 165])
    const { work, adherence } = run(
      [watts(600, 140, 'Warmup'), ...reps, watts(1200, 170), ...reps, watts(600, 125, 'Cooldown')],
      [[600, 150], ...ridden, [1200, 170], ...ridden, [600, 125]]
    )
    expect(work).toHaveLength(9)
    expect(adherence).toMatchObject(onTarget)
  })

  it.each([
    ['10 x 1 min', 10, 60, 300, 4],
    ['20 x 30/30', 20, 30, 320, 5]
  ])('labels the reps of %s when the last ones were skipped', (_name, reps, on, hard, skipped) => {
    const done = reps - skipped
    const { work } = run(
      [
        watts(600, 130, 'Warmup'),
        ...set(reps, watts(on, hard), watts(on, 125, 'Rest')),
        watts(600, 125, 'Cooldown')
      ],
      [[600, 135], ...set(done, [on, hard], [on, 125]), [skipped * on * 2, 125], [600, 120]]
    )
    expect(work.map((interval) => [interval.planned_step_id, interval.start_index])).toEqual(
      Array.from({ length: done }, (_, index) => [`step-${1 + 2 * index}`, 600 + index * 2 * on])
    )
  })

  it.each([600, 1200, 2400])(
    'calls a set stopped after two reps shortened, with %i s ridden home',
    (home) => {
      const { adherence } = run(
        [
          watts(600, 130, 'Warmup'),
          ...[6, 5, 4, 3, 2, 1].flatMap((minutes) => [
            watts(minutes * 60, 280),
            watts(120, 125, 'Rest')
          ]),
          watts(600, 125, 'Cooldown')
        ],
        [
          [600, 130],
          [360, 280],
          [120, 125],
          [300, 280],
          [120, 125],
          [home, 130]
        ]
      )
      expect(adherence.executionClassification).toBe('shortened')
    }
  )

  const twelves = (reps: number, easy: number, type = 'Rest') => [
    watts(900, 140, 'Warmup'),
    ...set(reps, watts(720, 250), watts(360, easy, type)),
    watts(900, 115, 'Cooldown')
  ]
  const lapsOf = (parts: Array<[number, number]>) => ({
    id: 'laps',
    type: 'Ride',
    durationSec: parts.reduce((sum, [seconds]) => sum + seconds, 0),
    rawJson: {
      icu_intervals: parts.map(([seconds, value]) => ({
        type: value >= 200 ? 'WORK' : 'RECOVERY',
        moving_time: seconds,
        average_watts: value
      }))
    }
  })
  const adherenceOf = (steps: any[], parts: Array<[number, number]>, laps: boolean) => {
    const durationSec = steps.reduce((sum, { durationSeconds }) => sum + durationSeconds, 0)
    if (!laps) return run(steps, parts, 'Ride', durationSec).adherence
    return buildWorkoutAnalysisFactsV2({
      workout: lapsOf(parts),
      plannedWorkout: { durationSec, structuredWorkout: { steps } },
      sportSettings: { ftp: 250 } as any
    }).adherence
  }

  it.each([
    ['Run', 2.6, 2.9],
    ['Ride', 4.5, 11]
  ])('sees the breaks of a heart rate plan on hills (%s, %d and %d m/s)', (type, up, down) => {
    const beats = (durationSeconds: number, value: number, type: string) => ({
      type,
      durationSeconds,
      heartRate: { value, units: 'bpm' }
    })
    const lap = (type: string, moving_time: number, average_heartrate: number, speed: number) => ({
      type,
      moving_time,
      average_heartrate,
      average_speed: speed
    })
    const steps = [
      beats(900, 120, 'Warmup'),
      ...set(4, beats(480, 165, 'Active'), beats(240, 125, 'Rest')),
      beats(600, 115, 'Cooldown')
    ]
    const session = (breaks: number) => {
      const icu_intervals = [
        lap('RECOVERY', 900, 120, 3),
        ...set(3, lap('WORK', 480, 165, up), lap('RECOVERY', 240, breaks, down)).slice(0, -1)
      ]
      const durationSec = icu_intervals.reduce((sum, { moving_time }) => sum + moving_time, 0)
      return buildWorkoutAnalysisFactsV2({
        workout: { id: 'hills', type, durationSec, rawJson: { icu_intervals } },
        plannedWorkout: { durationSec: 4380, structuredWorkout: { steps } },
        sportSettings: { lthr: 165, maxHr: 190, thresholdPace: 4 } as any
      }).adherence.executionClassification
    }
    expect(session(125)).toBe('shortened')
    // No break in the effort, only in the speed
    expect(session(163)).toBe('unstructured_substitution')
  })

  describe.each([false, true])('with laps from the provider: %s', (laps) => {
    it('scores only the hard part of a repeat with a long easy part (CW-1363)', () => {
      const ridden: Array<[number, number]> = [
        [900, 140],
        ...set(3, [720, 250], [360, 125]),
        [900, 115]
      ]
      expect(adherenceOf(twelves(3, 140, 'Active'), ridden, laps)).toMatchObject({
        workIntervalHitRate: 100,
        executionClassification: 'as_prescribed'
      })
    })

    it.each([
      ['after three of four', 4, [250, 250, 250], 75],
      ['after two of six', 6, [250, 250], 33.3],
      ['after a weak third of four', 4, [250, 250, 215], 50]
    ] as Array<[string, number, number[], number]>)(
      'calls a set stopped %s shortened (CW-1364)',
      (_name, reps, done, workIntervalHitRate) => {
        const ridden = done.flatMap((value): Array<[number, number]> => [
          [360, 125],
          [720, value]
        ])
        expect(
          adherenceOf(twelves(reps, 125), [[900, 140], ...ridden.slice(1)], laps)
        ).toMatchObject({
          workIntervalHitRate,
          structureMatched: true,
          executionClassification: 'shortened'
        })
      }
    )

    it.each([6, 7, 8, 9])('calls ten short intervals stopped after %i shortened', (done) => {
      const minutes = (reps: number) => set(reps, watts(60, 300), watts(60, 125, 'Rest'))
      const steps = [watts(900, 140, 'Warmup'), ...minutes(10), watts(600, 115, 'Cooldown')]
      const ridden = set(done, [60, 300], [60, 125]).slice(0, -1)
      expect(adherenceOf(steps, [[900, 140], ...ridden], laps)).toMatchObject({
        workIntervalHitRate: done * 10,
        executionClassification: 'shortened'
      })
    })

    it('calls a set that ends in or after the last interval shortened', () => {
      for (const last of [660, 720]) {
        const ridden = [[900, 140], ...set(3, [720, 250], [360, 125]), [last, 250]] as Array<
          [number, number]
        >
        expect(adherenceOf(twelves(4, 125), ridden, laps)).toMatchObject({
          workIntervalHitRate: 100,
          executionClassification: 'shortened'
        })
      }
    })

    it('keeps the label of a shorter session that was a different one', () => {
      for (const ridden of [
        [
          [900, 140],
          [720, 320],
          [360, 125],
          [720, 320]
        ],
        [[900, 140], ...set(8, [60, 330], [120, 125])],
        // One long effort, two long ones, and three short ones at the planned power
        [
          [900, 140],
          [2160, 250]
        ],
        [
          [900, 140],
          [1500, 250],
          [360, 125],
          [1200, 250]
        ],
        [[900, 140], ...set(3, [180, 255], [180, 125])]
      ] as Array<Array<[number, number]>>) {
        expect(adherenceOf(twelves(4, 125), ridden, laps).executionClassification).toBe(
          'unstructured_substitution'
        )
      }
    })
  })

  it('counts a recovery spent in a pause by the time that passed', () => {
    const parts: Array<[number, number]> = [
      [600, 130],
      ...set(5, [300, 270], [10, 120]),
      [600, 120]
    ]
    const values = parts.flatMap(([seconds, value]) => Array<number>(seconds).fill(value))
    let second = -1
    const time = values.map((value, index) => {
      // Recording stopped for the rest of each recovery
      second += index > 0 && value === 270 && values[index - 1] === 120 ? 171 : 1
      return second
    })
    const steps = [
      watts(600, 130, 'Warmup'),
      ...set(5, watts(300, 270), watts(180, 120, 'Rest')),
      watts(600, 120, 'Cooldown')
    ]
    const rests = buildDetectedIntervalCandidate(
      { type: 'Ride', streams: { time, watts: values } },
      { structuredWorkout: { steps } },
      { ...REFS, ftp: 250 }
    ).intervals.filter((interval) => interval.type === 'RECOVERY')

    // The last one has no pause after it
    expect(rests.slice(0, 4).map((interval) => interval.duration)).toEqual(Array(4).fill(179))
  })

  it('labels a session by the intervals that missed the target', () => {
    const labelOf = (watts: number[]) =>
      analyze(
        ride([
          [900, 150],
          ...watts.flatMap((value): Array<[number, number]> => [
            [240, value],
            [240, 150]
          ]),
          [900, 150]
        ]),
        [step(900, 50), repeat(watts.length, step(240, 100), step(240, 50)), step(900, 50)]
      ).adherence
    // Far below once, and too hard in most of the others
    const hard = labelOf([246, 345, 345, 345, 345, 345, 345, 300, 300, 300])
    expect(hard.targetUndershootPct).toBeGreaterThanOrEqual(8)
    expect(hard.executionClassification).toBe('intensity_inflated')
    const easy = labelOf([390, 252, 252, 252, 252, 252, 252, 252, 300, 300])
    expect(easy.targetOvershootPct).toBeGreaterThanOrEqual(8)
    expect(easy.executionClassification).toBe('intensity_reduced')
    // One extreme interval, and one miss among many that were only just good enough
    for (const watts of [
      [264, 261, 261, 261, 457],
      [276, 273, 273, 273, 272, 341]
    ]) {
      expect(labelOf(watts).executionClassification).toBe('intensity_reduced')
    }
  })
})
