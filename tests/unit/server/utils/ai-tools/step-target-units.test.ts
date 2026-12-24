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
    ['power', { unit: '%', value: 95 }, { units: '%', value: 95 }],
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
    ['heartRate', { units: '%', mode: 'hr', value: 85 }, { units: 'LTHR', value: 85 }],
    ['heartRate', { units: '%', mode: 'percentThr', value: 95 }, { units: 'LTHR', value: 95 }],
    ['heartRate', { units: 'bpm (85% LTHR)', value: 145 }, { units: 'bpm', value: 145 }],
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
    ['power', { units: 'w', value: '95%' }],
    ['heartRate', { units: 'bpm', value: '85%' }],
    ['heartRate', { value: 85 }],
    ['heartRate', { units: '%HRR', value: 70 }]
  ])('asks for the units of %s %j', (metric, target) => {
    expect(label(metric, target)).toEqual({ error: expect.stringContaining(metric) })
  })

  it.each([
    ['power', { value: 95 }, '8 min at 95% FTP', { units: '%', value: 95 }],
    ['power', { value: 95 }, '8 min at 95 %', { units: '%', value: 95 }],
    ['power', { range: range(88, 94) }, 'at 88-94% of FTP', { units: '%', range: range(88, 94) }],
    ['power', { value: 95 }, 'Easy spin at 95W', { units: 'w', value: 95 }],
    ['heartRate', { value: 85 }, 'at 85% LTHR', { units: 'LTHR', value: 85 }],
    ['heartRate', { value: 80 }, 'at 80% of max HR', { units: 'HR', value: 0.8 }],
    ['heartRate', { value: 110 }, 'below 110 bpm', { units: 'bpm', value: 110 }],
    ['power', { value: 95 }, '3x8 min at 95% with 4 min easy', { units: '%', value: 95 }],
    ['power', { value: 95 }, '95 percent of your FTP', { units: '%', value: 95 }],
    ['power', { value: 95 }, '95% FTP (95% LTHR)', { units: '%', value: 95 }],
    ['heartRate', { value: 95 }, '95% FTP (95% LTHR)', { units: 'LTHR', value: 95 }],
    ['heartRate', { value: 85 }, '85% (of max HR)', { units: 'HR', value: 0.85 }]
  ])('reads the unit of %s %o from "%s"', (metric, target, description, expected) => {
    const step: any = { [metric]: target, description }
    expect(labelTargetUnits({ steps: [step] })).toBeNull()
    expect(step[metric]).toEqual(expected)

    const child: any = { [metric]: { ...target } }
    expect(labelTargetUnits({ steps: [{ description, steps: [child] }] })).toBeNull()
  })

  it.each([
    ['power', { value: 95 }, 'Hard'],
    ['power', { value: 95 }, '195 W, then 55% FTP'],
    ['power', { value: 85 }, 'at 85% of max HR'],
    ['heartRate', { value: 95 }, 'at 95% FTP'],
    ['power', { value: 85 }, 'Keep heart rate at 85%'],
    ['power', { value: 90 }, '90% (of max HR)'],
    ['power', { value: 5 }, 'climb at 5% grade'],
    ['power', { value: 4 }, 'at 4 W/kg'],
    ['power', { value: 4 }, '4 W per kg'],
    ['power', { value: 4 }, '4 W·kg-1'],
    ['power', { value: 100 }, 'MAP intervals at 100%'],
    ['power', { value: 85 }, 'Puls bei 85%'],
    ['power', { value: 220 }, 'Sprint at 220% effort'],
    ['heartRate', { value: 85 }, '85% of max heart rate reserve'],
    ['power', { value: 60 }, 'Cadence 60 w/ 95% FTP'],
    ['power', { value: 95 }, '4 min at 95% FTP, 2 min at 95 W'],
    ['power', { range: range(88, 95) }, 'at 94-95 w'],
    ['heartRate', { value: 85 }, '85% of max power'],
    ['heartRate', { value: 85 }, '85% of threshold power'],
    ['heartRate', { value: 85 }, '85% effort then max sprint'],
    ['heartRate', { value: 85 }, '85% heart rate']
  ])('still refuses %s %o with the text "%s"', (metric, target, description) => {
    expect(labelTargetUnits({ steps: [{ [metric]: target, description }] })).toContain(
      'no known units'
    )
  })

  it('does not read a number of the other metric from the parent', () => {
    const child = { power: { value: 85 }, name: '85% of max HR' }
    expect(labelTargetUnits({ steps: [{ name: 'Main set at 85%', steps: [child] }] })).toContain(
      'no known units'
    )
  })

  it('prefers the text of the step to the text of its parent', () => {
    const child: any = { power: { value: 95 }, name: 'Rest at 95 W' }
    expect(labelTargetUnits({ steps: [{ name: '95% FTP', steps: [child] }] })).toBeNull()
    expect(child.power.units).toBe('w')
  })
})

describe('rarer spellings of a target (CW-1260)', () => {
  it.each([
    ['heartRate', { units: '% of max bpm', value: 80 }, { units: 'HR', value: 0.8 }],
    ['heartRate', { units: '%', mode: 'percentHr', value: 80 }, { units: 'HR', value: 0.8 }],
    ['power', { units: '%', min: 88, max: 94 }, { units: '%', range: range(88, 94) }],
    ['power', { units: '%', range: { min: 88, max: 94 } }, { units: '%', range: range(88, 94) }],
    ['power', '95%', { units: '%', value: 95 }],
    ['power', { value: '95 %' }, { units: '%', value: 95 }],
    ['power', { min: '88%', max: '94%' }, { units: '%', range: range(88, 94) }],
    ['heartRate', '95%', { units: 'LTHR', value: 95 }]
  ])('reads %s %j', (metric, target, expected) => {
    expect(label(metric, target)).toEqual(expected)
  })

  it('does not read a percentage of heart rate reserve as one of threshold', () => {
    expect(label('heartRate', { units: '%', mode: 'percentHrr', value: 70 })).toHaveProperty(
      'error'
    )
  })

  it('lets the text of the step say what a "%" string is a percentage of', () => {
    const step: any = { name: '80% max HR', heartRate: '80%' }
    expect(labelTargetUnits({ steps: [step] })).toBeNull()
    expect(step.heartRate).toEqual({ units: 'HR', value: 0.8 })
  })

  it('names the step it refuses', () => {
    expect(labelTargetUnits({ steps: [{ name: 'Over-unders', power: 95 }] })).toContain(
      'step "Over-unders"'
    )
  })
})
