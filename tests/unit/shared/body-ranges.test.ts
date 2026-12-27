import { describe, expect, it } from 'vitest'
import {
  BODY_RANGES,
  impossibleFields,
  isImpossibleMeasurement,
  isPossibleBirthDate
} from '../../../shared/body-ranges'
import { BODY_RANGE_ERRORS } from '../../../server/utils/body-range-errors'

const LB = 0.45359237

describe('impossibleFields', () => {
  it.each([
    [{ weight: 61, sleepHours: 7.8, systolic: 120, diastolic: 80 }, []],
    [{ weight: null, sleepHours: undefined }, []],
    [{ weight: 610, sleepHours: 78 }, ['weight', 'sleepHours']],
    [{ systolic: 80, diastolic: 120 }, ['systolic', 'diastolic']]
  ])('%j', (entry, fields) => {
    expect(impossibleFields(entry)).toEqual(fields)
  })

  it('leaves stored values alone and compares a new pressure with the stored other half', () => {
    const stored = { weight: 610, systolic: 80, diastolic: 120 }
    expect(impossibleFields({ ...stored }, stored)).toEqual([])
    expect(impossibleFields({ systolic: 90 }, stored)).toEqual(['systolic'])
    expect(impossibleFields({ systolic: 130 }, stored)).toEqual([])
  })
})

it('names the limits that are checked', () => {
  const { weight, height, bodyFat } = BODY_RANGES
  const pounds = [Math.ceil(weight.min / LB), Math.floor(weight.max / LB)]
  expect(BODY_RANGE_ERRORS.weight).toContain(`${weight.min} and ${weight.max} kg`)
  expect(BODY_RANGE_ERRORS.weight).toContain(`${pounds[0]} and ${pounds[1]} lb`)
  expect(BODY_RANGE_ERRORS.height).toContain(`${height.min} and ${height.max} cm`)
  expect(BODY_RANGE_ERRORS.bodyFat).toContain(`${bodyFat.min} and ${bodyFat.max}%`)
})

it.each([
  ['waist', 80, false],
  ['waist', -80, true],
  ['left_calf', 0, true],
  ['neck', 900, true],
  ['bone_mass_kg', 3.1, false],
  ['custom:grip', 0, false],
  ['custom:grip', -1, true]
])('checks a measurement of %s %s', (metricKey, value, impossible) => {
  expect(isImpossibleMeasurement(metricKey, value)).toBe(impossible)
})

it.each([
  ['1985-03-01', true],
  ['2026-12-26', false],
  ['2030-01-01', false],
  ['1890-01-01', false],
  ['', false]
])('checks the birth date %s', (birthDate, possible) => {
  expect(isPossibleBirthDate(birthDate, '2026-12-26')).toBe(possible)
})
