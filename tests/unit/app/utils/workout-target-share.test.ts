import { describe, expect, it } from 'vitest'
import { targetMidpoint, toThresholdShare } from '~/utils/workout-target-share'

const athlete = { ftp: 250, lthr: 160, maxHr: 190, thresholdPace: 4 }
const unknown = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 }

describe('toThresholdShare', () => {
  it('compares watts, bpm and speed with the threshold and keeps what was written', () => {
    expect(toThresholdShare({ value: 200, units: 'w' }, 'power', athlete)).toMatchObject({
      value: 0.8,
      originalValue: 200,
      originalUnits: 'W'
    })
    expect(
      toThresholdShare({ range: { start: 144, end: 152 }, units: 'bpm' }, 'heartRate', athlete)
    ).toMatchObject({
      range: { start: expect.closeTo(0.9), end: expect.closeTo(0.95) },
      originalRange: { start: 144, end: 152 }
    })
    expect(toThresholdShare({ value: 3.8, units: 'm/s' }, 'pace', athlete).value).toBeCloseTo(0.95)
  })

  it('leaves shares alone and reads percentages', () => {
    expect(toThresholdShare({ value: 0.95 }, 'power', athlete)).toEqual({ value: 0.95 })
    expect(toThresholdShare({ value: 95, units: '%' }, 'power', athlete).value).toBeCloseTo(0.95)
  })

  it('turns a share of the maximum heart rate into one of the threshold', () => {
    const target = toThresholdShare({ value: 80, units: 'HR' }, 'heartRate', athlete)
    expect(target.value).toBeCloseTo(0.95)
    expect(target).toMatchObject({ originalValue: 80, originalUnits: '% max HR' })
  })

  it('uses the zones of the athlete, or marks the result as approximate', () => {
    const zones = [
      { min: 100, max: 120 },
      { min: 120, max: 144 }
    ]
    const own = toThresholdShare({ value: 2, units: 'hr_zone' }, 'heartRate', athlete, zones)
    expect(own).toMatchObject({ zone: 2, approximate: false })
    expect(targetMidpoint(own)).toBeCloseTo(0.825)
    expect(toThresholdShare({ value: 4, units: 'hr_zone' }, 'heartRate', unknown)).toMatchObject({
      zone: 4,
      approximate: true
    })
  })

  it('marks watts and bpm without a threshold as absolute', () => {
    expect(toThresholdShare({ value: 250, units: 'w' }, 'power', unknown)).toMatchObject({
      value: 250,
      absolute: true
    })
  })
})
