import { describe, expect, it } from 'vitest'
import { formatStepTarget } from '../../../../app/utils/step-target-text'

describe('formatStepTarget (CW-1437)', () => {
  it.each([
    [{ power: { value: 210, units: 'w' } }, '210 W'],
    [{ power: { range: { start: 200, end: 220 }, units: 'watts' } }, '200-220 W'],
    [{ power: { value: 0.95 } }, '95% FTP'],
    [{ power: { range: { start: 88, end: 94 }, units: '%' } }, '88-94% FTP'],
    [{ power: { range: { start: 2, end: 3 }, units: 'power_zone' } }, 'Z2-3'],
    [{ power: { range: { start: 0, end: 0.5 } } }, '0-50% FTP'],
    [{ power: { range: { start: 0, end: 100 }, units: 'w' } }, '0-100 W'],
    [{ power: { value: 0 } }, '-'],
    [{ heartRate: { value: 145, units: 'bpm' } }, '145 bpm'],
    [{ heartRate: { value: 145 } }, '145 bpm'],
    [{ heartRate: { range: { start: 0.8, end: 0.85 }, units: 'LTHR' } }, '80-85% LTHR'],
    [{ heartRate: { value: 75, units: 'HR' } }, '75% max HR'],
    [{ pace: { range: { start: 3.125, end: 3.3334 }, units: 'm/s' } }, '5:20/km-5:00/km'],
    [{ pace: { value: 5, units: 'min/km' } }, '5:00/km'],
    [{ pace: { value: 0.9, units: 'pace' } }, '90% pace'],
    [{ pace: { kind: 'zone', zone: 2, range: { start: 2.2, end: 2.4 }, units: 'm/s' } }, 'Z2'],
    [{ power: { unresolved: true, value: 5 }, heartRate: { value: 130, units: 'bpm' } }, '130 bpm'],
    [{ name: 'Rest' }, '-']
  ])('formats %j', (step, text) => {
    expect(formatStepTarget(step)).toBe(text)
  })
})
