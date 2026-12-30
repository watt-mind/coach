import { describe, expect, it } from 'vitest'
import {
  buildWorkoutAnalysisFactsV2,
  formatActualIntervalsForPrompt
} from '../../../../server/utils/workout-analysis-facts'

const SETTINGS = { ftp: 250, lthr: 160, maxHr: 190, thresholdPace: 4 } as any

type Part = { seconds: number; watts?: number; hr?: number; speed?: number }
const speeds = (start: number, end: number) => ({ pace: { range: { start, end }, units: 'm/s' } })
const SET = 4

/** An easy start, four intervals with recoveries, and an easy end. */
const session = (type: string, hard: Omit<Part, 'seconds'>, easy: Omit<Part, 'seconds'>) => {
  const set = Array.from({ length: SET }, () => [
    { seconds: 300, ...hard },
    { seconds: 180, ...easy }
  ]).flat()
  const parts: Part[] = [{ seconds: 600, ...easy }, ...set, { seconds: 420, ...easy }]
  const stream = (key: 'watts' | 'hr' | 'speed') =>
    parts.some((part) => part[key] !== undefined)
      ? parts.flatMap((part) => Array.from({ length: part.seconds }, () => part[key] ?? 0))
      : undefined
  const durationSec = parts.reduce((sum, { seconds }) => sum + seconds, 0)
  return {
    id: 'session',
    title: 'Session',
    type,
    durationSec,
    ftp: SETTINGS.ftp,
    deviceName: 'Garmin',
    streams: {
      time: Array.from({ length: durationSec }, (_, index) => index),
      watts: stream('watts'),
      heartrate: stream('hr'),
      velocity: stream('speed')
    }
  }
}

const planOf = (hard: any, easy: any, reps = SET) => {
  const step = (type: string, durationSeconds: number, target: any) => ({
    type,
    durationSeconds,
    ...target
  })
  return {
    durationSec: 1020 + reps * 480,
    structuredWorkout: {
      steps: [
        step('Warmup', 600, easy),
        { reps, steps: [step('Active', 300, hard), step('Rest', 180, easy)] },
        step('Cooldown', 420, easy)
      ]
    }
  }
}
const bpm = (start: number, end: number) => ({ heartRate: { range: { start, end }, units: 'bpm' } })
const watts = (start: number, end: number) => ({ power: { range: { start, end }, units: 'w' } })

const adherenceOf = (workout: any, plan: any) =>
  buildWorkoutAnalysisFactsV2({ workout, plannedWorkout: plan, sportSettings: SETTINGS }).adherence

describe('targets in another metric than the one the intervals are found by (CW-1592)', () => {
  const heartRatePlan = planOf(bpm(150, 160), bpm(110, 125))
  const powerPlan = planOf(watts(230, 245), watts(120, 150))

  it('compares a heart rate target of a ride with the heart rate', () => {
    const ridden = (hr: number) =>
      session('Ride', { watts: 240, hr, speed: 9 }, { watts: 130, hr: 118, speed: 7 })
    expect(adherenceOf(ridden(155), heartRatePlan)).toMatchObject({
      workIntervalHitRate: 100,
      recoveryHitRate: 100,
      executionClassification: 'as_prescribed'
    })
    expect(adherenceOf(ridden(135), heartRatePlan)).toMatchObject({
      workIntervalHitRate: 0,
      executionClassification: 'intensity_reduced'
    })
    expect(formatActualIntervalsForPrompt(ridden(155), heartRatePlan, SETTINGS)).toContain(
      '240W | 155bpm'
    )
  })

  it('compares a power target of a run with the power', () => {
    const run = (power: number) =>
      session('Run', { watts: power, hr: 160, speed: 4 }, { watts: 135, hr: 130, speed: 2.4 })
    expect(adherenceOf(run(236), powerPlan)).toMatchObject({
      workIntervalHitRate: 100,
      recoveryHitRate: 100,
      executionClassification: 'as_prescribed'
    })
    expect(adherenceOf(run(190), powerPlan)).toMatchObject({
      workIntervalHitRate: 0,
      executionClassification: 'intensity_reduced'
    })
  })

  it('keeps a recovery spent standing still as missed', () => {
    const run = session('Run', { speed: 4 }, { speed: 0 })
    expect(adherenceOf(run, planOf(speeds(3.9, 4.1), speeds(2.2, 2.6)))).toMatchObject({
      workIntervalHitRate: 100,
      recoveryHitRate: 0
    })
  })

  it('leaves out the intervals without readings when a sensor stops', () => {
    const run = session(
      'Run',
      { watts: 236, hr: 155, speed: 4 },
      { watts: 135, hr: 118, speed: 2.4 }
    )
    // Just into the third interval
    const stop = 600 + 2 * 480 + 20
    const { time } = run.streams
    const from = (values: number[]) => values.map((value, index) => (index < stop ? value : 0))
    const streams = {
      ...run.streams,
      watts: from(run.streams.watts!),
      heartrate: from(run.streams.heartrate!),
      extrasMeta: { powerReadings: { gaps: [[stop, time.length]] } }
    }
    for (const plan of [powerPlan, heartRatePlan]) {
      expect(adherenceOf({ ...run, streams }, plan)).toMatchObject({
        workIntervalHitRate: 100,
        recoveryHitRate: 100,
        workIntervalHitRateReliable: false
      })
    }
  })

  it('does not take a steady run for stopped intervals when the foot pod shows 0 W', () => {
    const run = session('Run', { hr: 154, speed: 3 }, { hr: 130, speed: 3 })
    const length = 600 + 4 * 480
    const each = (value: (second: number) => number) =>
      Array.from({ length }, (_, second) => value(second))
    const streams = {
      time: each((second) => second),
      heartrate: each((second) => (second < 600 ? 130 : 154)),
      velocity: each((second) => 3 + 0.1 * Math.sin(second / 37)),
      watts: each((second) => (second < 600 ? 200 : 0))
    }
    const { structureMatched, executionClassification } = adherenceOf(
      { ...run, durationSec: length, streams },
      planOf(bpm(150, 160), bpm(110, 125), 8)
    )
    expect({ structureMatched, executionClassification }).toEqual({
      structureMatched: false,
      executionClassification: 'unstructured_substitution'
    })
  })

  it('leaves other measures of a ride with only heart rate and speed alone', () => {
    const ride = session('Ride', { hr: 155, speed: 9 }, { hr: 118, speed: 7 })
    const facts = buildWorkoutAnalysisFactsV2({
      workout: ride,
      plannedWorkout: heartRatePlan,
      sportSettings: SETTINGS
    })
    expect(facts.performanceSignals.durability.repeatabilityScore).toBeNull()
  })

  it('does not call an interval missed that has nothing to compare', () => {
    const ride = session('Ride', { watts: 240 }, { watts: 130 })
    const run = session('Run', { speed: 4 }, { speed: 2.4 })
    for (const [workout, plan] of [
      [ride, heartRatePlan],
      [run, powerPlan]
    ]) {
      expect(adherenceOf(workout, plan)).toMatchObject({
        workIntervalHitRate: null,
        recoveryHitRate: null,
        executionClassification: 'not_assessable'
      })
    }
  })
})
