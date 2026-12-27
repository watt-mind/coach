import { describe, expect, it } from 'vitest'
import {
  convertOldTemplateSteps,
  setStepMinutes,
  setStepPercent,
  stepMinutes,
  stepPercent
} from '../../../../app/utils/template-steps'

describe('steps of a workout template', () => {
  it('reads the share of FTP in every form it is stored', () => {
    expect(stepPercent({ power: { value: 0.55 } })).toBe(55)
    expect(stepPercent({ power: { value: 0.9, units: '%ftp' } })).toBe(90)
    expect(stepPercent({ power: { value: 90, units: '%ftp' } })).toBe(90)
    expect(stepPercent({ power: { value: 72, units: '%' } })).toBe(72)
  })

  it('leaves other targets alone', () => {
    expect(stepPercent({ power: { value: 250, units: 'w' } })).toBeNull()
    expect(stepPercent({ power: { value: 250 } })).toBeNull()
    expect(stepPercent({ power: { range: { start: 0.5, end: 0.6 } } })).toBeNull()
    expect(stepPercent({ heartRate: { value: 0.8 } })).toBeNull()
  })

  it('always stores a share of FTP, at most 300 %', () => {
    const step: any = { power: { value: 90, units: '%ftp' } }
    setStepPercent(step, 95)
    expect(step.power).toEqual({ value: 0.95, units: '%ftp' })
    setStepPercent(step, 800)
    expect(stepPercent(step)).toBe(300)
  })

  it('stores seconds', () => {
    const step: any = { duration: 600 }
    setStepMinutes(step, 7.5)
    expect(step).toEqual({ duration: 450, durationSeconds: 450 })
    expect(stepMinutes(step)).toBe(7.5)
  })

  it('converts steps of the old editor once, and no others', () => {
    const steps: any[] = [
      { type: 'WORK', duration: 10, intensity: 80 },
      { type: 'Active', duration: 600, power: { value: 0.8 } }
    ]
    convertOldTemplateSteps(steps)
    convertOldTemplateSteps(steps)
    expect(steps[0]).toMatchObject({ type: 'Active', durationSeconds: 600, power: { value: 0.8 } })
    expect(steps[1]).toEqual({ type: 'Active', duration: 600, power: { value: 0.8 } })
  })
})

it('lets a typed time replace the distance, but not an emptied or equal one', () => {
  const step = () => ({ durationSeconds: 270, distance: 1000 }) as any
  const typed = step()
  setStepMinutes(typed, 5)
  expect(typed).toEqual({ durationSeconds: 300 })

  for (const minutes of [0, 4.5]) {
    const kept = step()
    setStepMinutes(kept, minutes)
    expect(kept.distance).toBe(1000)
  }
})
