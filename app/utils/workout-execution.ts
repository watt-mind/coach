import { flattenWorkoutSteps, getStepDuration } from '~/utils/workout-analytics'
import { resolveWorkoutChartSportSettings } from '~/utils/workoutChartContext'
import { resolveStepTargetValue, type ChartMetric } from '#shared/workout-render-model'

export interface PlannedBlock {
  /** Seconds from the start of the plan. */
  start: number
  end: number
  /** Target at the start and at the end of the block, in watts, bpm or m/s. */
  from: number
  to: number
  isWork: boolean
  /** Name that the interval detection gives to this step. */
  stepId?: string
}

const EASY_STEPS = /^(warm|cool|rest|recover)/i
// Two targets this close belong to the same set of intervals.
const SAME_SET_RATIO = 0.92

function asTarget(target: any) {
  return typeof target === 'number' ? { value: target } : target
}

/**
 * The targets of a structured plan over time, for drawing them behind a recording. Steps without a
 * target for the metric leave a gap. A plan with an untimed step (lap button, distance) returns
 * nothing, because the position of every later step would be a guess.
 */
export function getPlannedBlocks(
  plannedWorkout: any,
  metric: ChartMetric,
  sportSettings?: any
): PlannedBlock[] {
  const steps = flattenWorkoutSteps(plannedWorkout?.structuredWorkout?.steps ?? [])
  if (steps.some((step) => getStepDuration(step) <= 0)) return []

  const settings = resolveWorkoutChartSportSettings(plannedWorkout, sportSettings)
  const zones = {
    power: { unit: 'watts' as const, ranges: settings.powerZones },
    heartRate: { unit: 'bpm' as const, ranges: settings.hrZones },
    pace: {
      unit: 'm/s' as const,
      ranges: settings.paceZones,
      thresholdMps: settings.thresholdPace
    }
  }

  const blocks: PlannedBlock[] = []
  let start = 0
  for (const [index, step] of steps.entries()) {
    const end = start + getStepDuration(step)
    const targets = {
      ...step,
      power: asTarget(step.power),
      heartRate: asTarget(step.heartRate ?? step.hr),
      pace: asTarget(step.pace)
    }
    const target = { power: targets.power, hr: targets.heartRate, pace: targets.pace }[metric]
    const middle = resolveStepTargetValue(targets, metric, settings, zones)

    if (middle > 0) {
      const { start: low, end: high } = target?.range ?? {}
      const isRamp = Boolean(step.ramp || target?.ramp) && low + high > 0
      blocks.push({
        start,
        end,
        from: isRamp ? (middle * 2 * low) / (low + high) : middle,
        to: isRamp ? (middle * 2 * high) / (low + high) : middle,
        isWork: !EASY_STEPS.test(String(step.type ?? '')),
        stepId: `step-${index}`
      })
    }
    start = end
  }
  return blocks
}

export function getPlannedValueAt(blocks: PlannedBlock[], seconds: number): number | null {
  const block = blocks.find(({ start, end }) => seconds >= start && seconds < end)
  if (!block) return null
  return (
    block.from + ((block.to - block.from) * (seconds - block.start)) / (block.end - block.start)
  )
}

/** Seconds of all steps of a plan, with or without a target. */
export function getPlannedSeconds(plannedWorkout: any): number {
  return flattenWorkoutSteps(plannedWorkout?.structuredWorkout?.steps ?? []).reduce(
    (sum, step) => sum + getStepDuration(step),
    0
  )
}

/**
 * Mechanical work of a power plan. Null when a part of the plan has no power target, because the
 * work of the rest can't be compared with that of a whole workout.
 */
export function getPlannedKilojoules(
  blocks: PlannedBlock[],
  planSeconds = blocks.at(-1)?.end ?? 0
): number | null {
  const covered = blocks.reduce((sum, { start, end }) => sum + (end - start), 0)
  if (covered < planSeconds) return null
  return Math.round(
    blocks.reduce((sum, { start, end, from, to }) => sum + ((from + to) / 2) * (end - start), 0) /
      1000
  )
}

/**
 * The target of each recorded work interval. Only a plan with the same number of work steps says
 * which step an interval was, so any other plan gives no targets.
 */
export function matchIntervalTargets(blocks: PlannedBlock[], intervalCount: number): number[] {
  const targets = blocks.filter(({ isWork }) => isWork).map(({ from, to }) => (from + to) / 2)
  if (targets.length === intervalCount) return targets

  const hardest = Math.max(...targets)
  const mainSet = targets.filter((target) => target >= hardest * SAME_SET_RATIO)
  return mainSet.length === intervalCount ? mainSet : []
}

/** How long an interval took without its pauses. Its averages cover this time. */
export function getIntervalSeconds(interval: {
  duration: number
  moving_duration?: number | null
}): number {
  return Number(interval.moving_duration ?? interval.duration)
}

export interface WorkIntervalRow {
  number: number
  /** Seconds. */
  duration: number
  /** Watts, bpm or m/s, depending on the metric. */
  average: number
  heartRate: number
  target?: number
}

const AVERAGE_FIELD = { power: 'avg_power', hr: 'avg_heartrate', pace: 'avg_pace' }

/** The recorded work intervals, each with its target when the plan says which one it was. */
export function getWorkIntervalRows(
  intervals: any[],
  blocks: PlannedBlock[],
  metric: ChartMetric
): WorkIntervalRow[] {
  const work = intervals.filter(({ type }) => type === 'WORK')
  // Detected intervals know their step. A skipped one leaves fewer intervals than planned.
  const detectedAs = work.map(({ planned_step_id: id }) =>
    id ? blocks.find(({ isWork, stepId }) => isWork && stepId === id) : undefined
  )
  const targets = detectedAs.every((block) => block)
    ? detectedAs.map((block) => (block!.from + block!.to) / 2)
    : matchIntervalTargets(blocks, work.length)
  return work
    .map((interval, index) => ({
      number: index + 1,
      duration: getIntervalSeconds(interval),
      average: Number(interval[AVERAGE_FIELD[metric]]) || 0,
      heartRate: Number(interval.avg_heartrate) || 0,
      target: targets[index]
    }))
    .filter(({ average }) => average > 0)
}

/**
 * The average of a set of intervals against its target. Intervals with different targets have no
 * common average that says something, so they give null.
 */
export function summarizeIntervalSet(
  rows: WorkIntervalRow[]
): { count: number; average: number; target: number } | null {
  if (!rows.length || rows.some(({ target }) => !target)) return null
  const targets = rows.map(({ target }) => target!)
  if (Math.min(...targets) < Math.max(...targets) * SAME_SET_RATIO) return null

  const weigh = (value: (row: WorkIntervalRow) => number) =>
    rows.reduce((sum, row) => sum + value(row) * row.duration, 0) /
    rows.reduce((sum, { duration }) => sum + duration, 0)
  return {
    count: rows.length,
    average: weigh(({ average }) => average),
    target: weigh(({ target }) => target!)
  }
}

/** The metric that shows best whether the workout went as planned. */
export function getExecutionMetric(
  streams: Partial<Record<'watts' | 'heartrate' | 'velocity', unknown>> | null | undefined,
  isPaceSport: boolean,
  hasTargets: (metric: ChartMetric) => boolean
): ChartMetric | null {
  const isRecorded = (values: unknown) =>
    Array.isArray(values) && values.some((value) => Number(value) > 0)

  const recorded = (
    [
      ['power', streams?.watts],
      ...(isPaceSport
        ? ([
            ['pace', streams?.velocity],
            ['hr', streams?.heartrate]
          ] as const)
        : ([
            ['hr', streams?.heartrate],
            ['pace', streams?.velocity]
          ] as const))
    ] as const
  )
    .filter(([, values]) => isRecorded(values))
    .map(([metric]) => metric)

  return recorded.find(hasTargets) ?? recorded[0] ?? null
}

/** Average over the last `windowSeconds`, so that a line shows the effort and not every pedal stroke. */
export function smoothOverTime(
  time: number[],
  values: (number | null)[],
  windowSeconds: number
): (number | null)[] {
  let first = 0
  let sum = 0
  let count = 0
  const add = (index: number, sign: 1 | -1) => {
    const value = values[index]
    if (typeof value !== 'number' || !Number.isFinite(value)) return
    sum += sign * value
    count += sign
  }

  return time.map((now, index) => {
    add(index, 1)
    while (time[first]! < now - windowSeconds) {
      add(first, -1)
      first += 1
    }
    return count > 0 ? sum / count : null
  })
}
