import { describe, expect, it } from 'vitest'
import {
  buildIntervalsWorkoutUpdate,
  normalizeIntervalsWellness,
  normalizeIntervalsWorkout
} from '../../../../server/utils/intervals'
import { readIntervalsFitness, readIntervalsLoad } from '../../../../server/utils/intervals-loads'

const load = (icu_training_load: unknown, times: object = { moving_time: 3600 }) =>
  readIntervalsLoad({ icu_training_load, ...times }, 'icu_training_load')

describe('a load from Intervals.icu', () => {
  it('counts as missing when it is negative or out of reach', () => {
    expect(load(-2147483648)).toBeNull()
    expect(load(301)).toBeNull()
    expect(load(150_000, { moving_time: 677 * 3600 })).toBeNull()
    expect(load(undefined)).toBeNull()
  })

  it('stays when it is possible', () => {
    expect(load(0)).toBe(0)
    expect(load(300)).toBe(300)
    expect(load(90, { moving_time: 600 })).toBe(90)
    // The moving time misses most of a gym session.
    expect(load(120, { moving_time: 60, elapsed_time: 5400 })).toBe(120)
    // Entered by hand, without a time
    expect(load(250, {})).toBe(250)
  })

  it('is not imported when it is impossible', () => {
    const activity = {
      id: 'i1',
      start_date: '2026-06-01T06:00:00Z',
      type: 'Ride',
      moving_time: 3600,
      icu_training_load: -2147483648,
      icu_hrss: 70,
      icu_ctl: -91_000_000,
      icu_atl: 40
    } as any
    const expected = { trainingLoad: null, tss: null, hrLoad: 70, ctl: null, atl: 40 }
    expect(normalizeIntervalsWorkout(activity, 'user-1')).toMatchObject(expected)
    expect(buildIntervalsWorkoutUpdate(activity, 'user-1', {})).toMatchObject(expected)
  })
})

describe('fitness from Intervals.icu', () => {
  it('counts as missing when it cannot be real', () => {
    expect(readIntervalsFitness(-1)).toBeNull()
    expect(readIntervalsFitness(8629)).toBeNull()
    expect(readIntervalsFitness(0)).toBe(0)
    expect(readIntervalsFitness(280)).toBe(280)
  })

  it('is not imported with a wellness record then', () => {
    const wellness = { id: '2026-06-01', ctl: -91_000_000, atl: 55 } as any
    expect(
      normalizeIntervalsWellness(wellness, 'user-1', new Date('2026-06-01T00:00:00Z'))
    ).toMatchObject({ ctl: null, atl: 55 })
  })
})
