import { athleteWeek } from '../../fixtures/athlete-week'
import { describe, expect, it } from 'vitest'
import { planResult } from '../../../../app/utils/plan-vs-done'

const plan = { durationSec: 3600, tss: 60 }

describe('planResult', () => {
  it.each([
    [{ durationSec: 3700, tss: 62 }, 'as_planned'],
    [{ durationSec: 3000, tss: 80 }, 'shorter'],
    [{ durationSec: 4200, tss: 60 }, 'longer'],
    [{ durationSec: 3600, tss: 45 }, 'easier'],
    [{ durationSec: 3600, tss: 75 }, 'harder']
  ])('compares %o with the plan', (done, result) => {
    expect(planResult(plan, done)).toBe(result)
  })

  it('does not compare a TRIMP load with a planned TSS', () => {
    expect(planResult(plan, { durationSec: 3600, trimp: 140 })).toBe('as_planned')
  })

  it('does not measure a plan by one of its recordings', () => {
    expect(planResult(plan, { durationSec: 1800, tss: 30, sharesPlan: true })).toBeNull()
    expect(planResult(plan, { durationSec: 1800, tss: 30, sharesPlan: false })).toBe('shorter')
  })

  it('does not measure a whole race by one of its legs', () => {
    const race = { type: 'Triathlon', title: 'Race', durationSec: 10800 }
    expect(planResult(race, { type: 'Swim', durationSec: 1080 })).toBeNull()
    expect(planResult(race, { type: 'Triathlon', durationSec: 10800 })).toBe('as_planned')
  })

  it('says nothing without a plan or without comparable numbers', () => {
    expect(planResult(null, { durationSec: 3600 })).toBeNull()
    expect(planResult({}, { durationSec: 3600, tss: 60 })).toBeNull()
    expect(planResult(plan, {})).toBeNull()
  })
})

describe('planResult of another sport (CW-1455)', () => {
  const run = { type: 'Run', durationSec: 3600, tss: 60 }

  it.each([
    ['Ride', 'other_sport'],
    ['WeightTraining', 'other_sport'],
    ['TrailRun', 'as_planned'],
    ['Workout', 'as_planned']
  ])('compares a planned run with a recorded %s', (type, result) => {
    expect(planResult(run, { type, durationSec: 3600, tss: 60 })).toBe(result)
  })
})

it('uses heart rate load when the provider sent an unedited zero', () => {
  const done = {
    durationSec: 3600,
    source: 'garmin',
    manuallyEditedFields: [],
    tss: 0,
    hrLoad: 48,
    trimp: 60
  }
  const target = { durationSec: 3600, tss: 55 }
  expect(planResult(target, done)).toBe('as_planned')
  expect(planResult(target, { ...done, manuallyEditedFields: ['tss'] })).toBe('easier')
})
it('compares a zero load with the plan but makes no claim for missing load', () => {
  const target = { durationSec: athleteWeek.ride.durationSec, tss: 55 }
  expect(planResult(target, athleteWeek.ride)).toBe('easier')
  expect(planResult(target, { durationSec: target.durationSec })).toBe('as_planned')
})

it.each([
  ['WheelchairPushRun', 'Run', 'other_sport'],
  ['Handcycle', 'Ride', 'other_sport'],
  ['Wheelchair', 'Handcycle', 'other_sport'],
  ['WheelchairPushWalk', 'Wheelchair', 'as_planned'],
  ['Handcycle', 'Hand Cycling', 'as_planned']
])('compares a planned %s with a recorded %s', (type, recorded, verdict) => {
  expect(planResult({ ...plan, type }, { ...plan, type: recorded })).toBe(verdict)
})
