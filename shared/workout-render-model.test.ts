import { describe, expect, it } from 'vitest'
import {
  formatStepTargetLabel,
  resolveCanonicalPaceMps,
  resolveStepChartIntensity
} from './workout-render-model'
import { createZoneProfileSnapshot } from './structured-workout-contract'

describe('workout render model', () => {
  const snapshot = createZoneProfileSnapshot({
    thresholdPace: 2.75,
    paceZones: [
      { min: 3.6, max: 3.9, name: 'Z4' },
      { min: 2.2, max: 2.4, name: 'Z2' },
      { min: 3.6, max: 3.9, name: 'Z4' }
    ]
  })

  it('resolves canonical pace zones from the captured snapshot', () => {
    const step = {
      pace: { metric: 'pace', kind: 'zone', zone: 2, rangeMps: { min: 2.2, max: 2.4 } }
    }
    expect(resolveCanonicalPaceMps(step.pace, snapshot)).toBeCloseTo(2.3, 5)
    expect(formatStepTargetLabel(step, 'pace', snapshot)).toBe('Z2')
  })

  it('returns zero chart intensity for unresolved targets', () => {
    const step = {
      pace: { metric: 'pace', kind: 'freeform', unresolved: true, raw: { value: 240 } }
    }
    expect(
      resolveStepChartIntensity(
        step,
        'pace',
        { ftp: 250, lthr: 170, maxHr: 190, thresholdPace: 2.75 },
        snapshot
      )
    ).toBe(0)
    expect(formatStepTargetLabel(step, 'pace', snapshot)).toBe('Unresolved pace')
  })

  it('does not infer pace from undeclared legacy magnitudes', () => {
    expect(resolveCanonicalPaceMps({ value: 240 }, snapshot)).toBeNull()
  })

  it.each([
    [{ power: { value: 210, units: 'w' } }, 'power', '210 W'],
    [{ power: { value: 0.9 } }, 'power', '90% FTP'],
    [{ heartRate: { value: 145, units: 'bpm' } }, 'hr', '145 bpm'],
    [{ heartRate: { value: 0.85, units: 'LTHR' } }, 'hr', '85% LTHR'],
    [{ heartRate: { value: 80, units: 'HR' } }, 'hr', '80% max HR']
  ] as const)('names %j in its own unit', (step, metric, label) => {
    expect(formatStepTargetLabel(step, metric)).toBe(label)
  })
})

describe('pace label', () => {
  it('rounds the whole time before it splits off the minutes', () => {
    const step = { pace: { value: 1000 / 599.8, units: 'm/s' } }
    expect(formatStepTargetLabel(step, 'pace')).toBe('10:00/km')
  })
})
