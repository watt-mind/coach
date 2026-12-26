import { describe, expect, it } from 'vitest'
import {
  getExecutionMetric,
  getPlannedBlocks,
  getPlannedKilojoules,
  getPlannedSeconds,
  getPlannedValueAt,
  getWorkIntervalRows,
  matchIntervalTargets,
  smoothOverTime,
  summarizeIntervalSet
} from '../../../../app/utils/workout-execution'

const warmup = { type: 'Warmup', durationSeconds: 1080, power: { value: 0.55 } }
const threshold = { type: 'Active', durationSeconds: 480, power: { value: 0.98 } }
const easy = { type: 'Rest', durationSeconds: 240, power: { value: 0.5 } }
const cooldown = { type: 'Cooldown', durationSeconds: 780, power: { value: 0.5 } }

const plan = (steps: unknown[]) => ({ structuredWorkout: { steps } })
const FOUR_BY_EIGHT = plan([
  warmup,
  threshold,
  easy,
  threshold,
  easy,
  threshold,
  easy,
  threshold,
  cooldown
])
const SETTINGS = { ftp: 262, lthr: 170, maxHr: 190 }

describe('planned blocks', () => {
  it('turns a 4x8 minute threshold plan into watts over time', () => {
    const blocks = getPlannedBlocks(FOUR_BY_EIGHT, 'power', SETTINGS)

    expect(blocks).toHaveLength(9)
    expect(blocks.at(-1)!.end).toBe(4500)
    expect(blocks[1]).toMatchObject({ start: 1080, end: 1560, isWork: true })
    expect(blocks[1]!.from).toBeCloseTo(256.8, 1)
    expect(getPlannedValueAt(blocks, 1559)).toBeCloseTo(256.8, 1)
    expect(getPlannedValueAt(blocks, 1560)).toBeCloseTo(131, 1)
    expect(getPlannedValueAt(blocks, 4500)).toBeNull()
    expect(getPlannedKilojoules(blocks)).toBe(845)
  })

  it('repeats the steps of a set', () => {
    const blocks = getPlannedBlocks(
      plan([{ reps: 4, steps: [threshold, easy] }]),
      'power',
      SETTINGS
    )
    expect(blocks.map(({ start }) => start)).toEqual([0, 480, 720, 1200, 1440, 1920, 2160, 2640])
  })

  it('draws a ramp from its first to its last value', () => {
    const ramp = { ...warmup, ramp: true, power: { range: { start: 0.4, end: 0.8 } } }
    const [block] = getPlannedBlocks(plan([ramp]), 'power', { ftp: 200 })
    expect(block!.from).toBeCloseTo(80)
    expect(block!.to).toBeCloseTo(160)
    expect(getPlannedValueAt([block!], 540)).toBeCloseTo(120)
  })

  it('reads heart rate targets against the threshold or the maximum they are stored for', () => {
    const steps = [
      { type: 'Active', durationSeconds: 60, heartRate: { value: 0.8 } },
      { type: 'Active', durationSeconds: 60, heartRate: { value: 0.8, units: '%hrmax' } },
      { type: 'Active', durationSeconds: 60, heartRate: { value: 0.8, units: 'HR' } },
      { type: 'Active', durationSeconds: 60, heartRate: { value: 150, units: 'bpm' } }
    ]
    const targets = getPlannedBlocks(plan(steps), 'hr', SETTINGS).map(({ from }) =>
      Math.round(from)
    )
    expect(targets).toEqual([136, 152, 152, 150])
  })

  it('shows absolute targets without the thresholds of the athlete', () => {
    const step = { type: 'Active', durationSeconds: 600 }
    const steps = [
      { ...step, power: { value: 200, units: 'W' }, heartRate: { value: 150, units: 'bpm' } }
    ]
    const blocks = getPlannedBlocks(plan(steps), 'power', {})
    expect(blocks).toMatchObject([{ from: 200, to: 200 }])
    expect(getPlannedKilojoules(blocks)).toBe(120)
    expect(getPlannedBlocks(plan(steps), 'hr', {})).toMatchObject([{ from: 150, to: 150 }])

    const pace = [{ ...step, pace: { value: 4, units: 'm/s' } }]
    expect(getPlannedBlocks(plan(pace), 'pace', {})).toMatchObject([{ from: 4, to: 4 }])
  })

  it('gives no work for a plan with power targets in only a part of it', () => {
    const steps = [
      { type: 'Active', durationSeconds: 600, power: { value: 100, units: 'W' } },
      { type: 'Active', durationSeconds: 3000, heartRate: { value: 140, units: 'bpm' } }
    ]
    const work = (planned: object) =>
      getPlannedKilojoules(getPlannedBlocks(planned, 'power', SETTINGS), getPlannedSeconds(planned))
    expect(work(plan(steps))).toBeNull()
    expect(work(plan([...steps].reverse()))).toBeNull()
    expect(work(FOUR_BY_EIGHT)).toBe(845)
  })

  it('draws nothing when the place of a step is unknown or the reference is missing', () => {
    expect(getPlannedBlocks(plan([warmup, { type: 'Active' }]), 'power', SETTINGS)).toEqual([])
    expect(getPlannedBlocks(FOUR_BY_EIGHT, 'power', {})).toEqual([])
    expect(getPlannedBlocks(null, 'power', SETTINGS)).toEqual([])
  })
})

describe('interval targets', () => {
  const blocks = getPlannedBlocks(FOUR_BY_EIGHT, 'power', SETTINGS)

  it('pairs intervals with the plan only when their number is the same', () => {
    expect(matchIntervalTargets(blocks, 4)).toHaveLength(4)
    expect(matchIntervalTargets(blocks, 3)).toEqual([])
    expect(matchIntervalTargets([], 4)).toEqual([])
  })

  it('finds the main set between easier riding', () => {
    const endurance = { type: 'Active', durationSeconds: 600, power: { value: 0.68 } }
    const mixed = getPlannedBlocks(plan([endurance, threshold, endurance, threshold]), 'power', {
      ftp: 200
    })
    expect(matchIntervalTargets(mixed, 2)).toEqual([196, 196])
  })

  it('gives detected intervals the target of their own step when one was skipped', () => {
    const steps = [warmup, 0.9, easy, 1, easy, 1.1].map((step) =>
      typeof step === 'number' ? { ...threshold, power: { value: step } } : step
    )
    const mixed = getPlannedBlocks(plan(steps), 'power', { ftp: 200 })
    const interval = (planned_step_id?: string) => ({
      type: 'WORK',
      duration: 480,
      avg_power: 200,
      planned_step_id
    })
    const targets = (intervals: unknown[]) =>
      getWorkIntervalRows(intervals as any[], mixed, 'power').map(({ target }) => target)
    expect(targets([interval('step-1'), interval('step-5')])).toEqual([
      expect.closeTo(180),
      expect.closeTo(220)
    ])
    expect(targets([interval(), interval()])).toEqual([undefined, undefined])
  })

  it('leaves the pauses out of the length of an interval', () => {
    const lap = { type: 'WORK', avg_power: 250 }
    const intervals = [
      { ...lap, duration: 600, moving_duration: 60 },
      { ...lap, duration: 60 }
    ]
    expect(getWorkIntervalRows(intervals, [], 'power').map(({ duration }) => duration)).toEqual([
      60, 60
    ])
  })
})

describe('execution metric', () => {
  const streams = { watts: [200], heartrate: [140], velocity: [3] }
  const none = () => false

  it('shows power, then heart rate, and pace first for a run without power', () => {
    expect(getExecutionMetric(streams, false, none)).toBe('power')
    expect(getExecutionMetric({ ...streams, watts: [0] }, false, none)).toBe('hr')
    expect(getExecutionMetric({ ...streams, watts: null }, true, none)).toBe('pace')
    expect(getExecutionMetric({ watts: [] }, false, none)).toBeNull()
  })

  it('prefers the metric that the plan has targets for', () => {
    expect(getExecutionMetric(streams, true, (metric) => metric === 'hr')).toBe('hr')
  })
})

it('averages over the time window, not over a number of samples', () => {
  expect(smoothOverTime([0, 10, 60], [100, 200, 300], 30)).toEqual([100, 150, 300])
  expect(smoothOverTime([0, 1], [null, 50], 30)).toEqual([null, 50])
})

describe('a set of intervals against its target', () => {
  const row = (number: number, average: number, target?: number, duration = 480) => ({
    number,
    average,
    target,
    duration,
    heartRate: 0
  })

  it('weighs the average by duration', () => {
    expect(summarizeIntervalSet([row(1, 270, 257), row(2, 240, 257, 240)])).toEqual({
      count: 2,
      average: 260,
      target: 257
    })
  })

  it('says nothing for missing or different targets', () => {
    expect(summarizeIntervalSet([])).toBeNull()
    expect(summarizeIntervalSet([row(1, 270), row(2, 260)])).toBeNull()
    expect(summarizeIntervalSet([row(1, 270, 257), row(2, 330, 320)])).toBeNull()
  })
})
