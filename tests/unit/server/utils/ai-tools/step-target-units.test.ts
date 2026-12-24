import { describe, expect, it } from 'vitest'
import { labelTargetUnits } from '../../../../../server/utils/ai-tools/step-target-units'

const label = (metric: string, target: unknown) => {
  const step = { [metric]: target }
  const error = labelTargetUnits({ steps: [{ steps: [step] }] })
  return error ? { error } : step[metric]
}
const range = (start: number, end: number) => ({ start, end })

describe('labelTargetUnits', () => {
  it.each([
    ['power', { mode: 'percentFtp', value: 95 }, { units: '%', value: 95 }],
    ['power', { units: '% FTP', range: range(88, 94) }, { units: '%', range: range(88, 94) }],
    ['power', { units: '%', start: 88, end: 94 }, { units: '%', range: range(88, 94) }],
    ['power', { units: '%', range: [88, 94] }, { units: '%', range: range(88, 94) }],
    ['power', { units: '%', value: '95' }, { units: '%', value: 95 }],
    ['power', { units: '%', value: 0.95 }, { units: '%', value: 0.95 }],
    ['power', { units: '%', value: 350 }, { units: '%', value: 350 }],
    ['power', { units: 'Watts', value: 210 }, { units: 'w', value: 210 }],
    ['power', { value: 250 }, { units: 'w', value: 250 }],
    ['power', { mode: 'zone', value: 4 }, { units: 'power_zone', value: 4 }],
    ['power', { zone: 4 }, { units: 'power_zone', value: 4, zone: 4 }],
    ['heartRate', { mode: 'percentLthr', value: 85 }, { units: 'LTHR', value: 85 }],
    ['heartRate', { mode: 'percentMaxHr', value: 80 }, { units: 'HR', value: 0.8 }],
    ['heartRate', { units: '% of threshold', value: 95 }, { units: 'LTHR', value: 95 }],
    ['heartRate', { units: '% threshold HR', value: 95 }, { units: 'LTHR', value: 95 }],
    ['heartRate', { mode: 'percentThreshold', value: 95 }, { units: 'LTHR', value: 95 }],
    ['heartRate', { units: '%', mode: 'percentMaxHr', value: 80 }, { units: 'HR', value: 0.8 }],
    ['heartRate', { units: '%', mode: 'range', value: 80 }, { units: 'LTHR', value: 80 }],
    ['heartRate', { units: 'hr_bpm', value: 110 }, { units: 'bpm', value: 110 }],
    ['heartRate', { units: '%HR', value: 80 }, { units: 'HR', value: 0.8 }],
    ['heartRate', { units: 'HR', value: 0.8 }, { units: 'HR', value: 0.8 }],
    ['heartRate', { units: 'HR', value: 150 }, { units: 'bpm', value: 150 }],
    ['heartRate', { units: 'bpm', value: 95 }, { units: 'bpm', value: 95 }],
    ['heartRate', { range: range(140, 150) }, { units: 'bpm', range: range(140, 150) }]
  ])('%s %j', (metric, target, expected) => {
    expect(label(metric, target)).toEqual(expected)
  })

  it.each([
    ['power', { value: 0.95 }],
    ['power', { text: 'as you feel' }],
    ['pace', { units: 'Pace', range: range(3.3, 3.6) }]
  ])('leaves %s %j as it is', (metric, target) => {
    expect(label(metric, structuredClone(target))).toEqual(target)
  })

  it.each([
    ['power', { value: 95 }],
    ['power', 95],
    ['power', { units: 'power', value: 95 }],
    ['heartRate', { value: 85 }],
    ['heartRate', { units: '%HRR', value: 70 }]
  ])('asks for the units of %s %j', (metric, target) => {
    expect(label(metric, target)).toEqual({ error: expect.stringContaining(metric) })
  })
})
