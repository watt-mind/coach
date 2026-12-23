import { describe, it, expect } from 'vitest'
import { applyTargetFormatPolicyToStep } from '../../../../trigger/utils/workout-targeting'
import { resolveWorkoutExportContext } from '../../../../server/utils/workout-export-settings'
import { WorkoutConverter } from '../../../../server/utils/workout-converter'
import { buildGarminTrainingPayload } from '../../../../server/utils/garmin-push'

const normalize = (step: any, mode: string, refs: Record<string, any> = {}, hrMode = 'bpm') => {
  applyTargetFormatPolicyToStep(
    step,
    {
      power: { mode, preferRange: false },
      heartRate: { mode: hrMode, preferRange: false },
      pace: { mode: 'percentPace', preferRange: false },
      cadence: { mode: 'rpm' }
    } as any,
    {
      ftp: 0,
      lthr: 0,
      maxHr: 0,
      thresholdPace: 0,
      hrZones: [],
      powerZones: [],
      paceZones: [],
      ...refs
    }
  )
  return step
}

const workout = (power: any) => ({
  title: 'Test',
  description: '',
  steps: [{ type: 'Active' as const, durationSeconds: 600, power }]
})

describe('targets without athlete thresholds', () => {
  it('keeps relative power relative and watts in watts', () => {
    expect(normalize({ power: { value: 0.9, units: '%' } }, 'watts').power).toEqual({
      value: 0.9,
      units: '%'
    })
    expect(normalize({ power: { value: 220, units: 'w' } }, 'percentFtp').power).toEqual({
      value: 220,
      units: 'w'
    })
  })

  it('does not turn a zone number into a percentage', () => {
    const zone = { value: 3, units: 'power_zone' }
    expect(normalize({ power: { ...zone } }, 'percentFtp', { ftp: 250 }).power).toEqual(zone)
    expect(
      normalize({ power: { ...zone } }, 'percentFtp', {
        ftp: 200,
        powerZones: [{}, {}, { min: 150, max: 170 }]
      }).power
    ).toMatchObject({ range: { start: 0.75, end: 0.85 }, units: '%' })
  })

  it('does not convert heart rate without LTHR or max HR', () => {
    expect(normalize({ heartRate: { value: 0.8, units: 'LTHR' } }, 'watts').heartRate).toEqual({
      value: 0.8,
      units: 'LTHR'
    })
    expect(
      normalize({ heartRate: { value: 140, units: 'bpm' } }, 'watts', {}, 'percentLthr').heartRate
    ).toEqual({ value: 140, units: 'bpm' })
  })

  it('has no export FTP when none is configured', () => {
    expect(resolveWorkoutExportContext({ workout: { user: { ftp: null } } }).ftp).toBeNull()
  })

  it('omits targets it cannot express from device files', () => {
    const relative = workout({ value: 0.8, units: '%' })
    const watts = workout({ value: 200, units: 'w' })

    expect(() => WorkoutConverter.toERG(relative)).toThrow('Set your FTP')
    expect(WorkoutConverter.toERG(watts)).not.toContain('FTP =')
    expect(WorkoutConverter.toERG(watts)).toContain('10.00\t200')
    expect(WorkoutConverter.toZWO(relative)).toContain('Power="0.8"')
    expect(WorkoutConverter.toZWO(watts)).toContain('<FreeRide Duration="600"')
    expect(() => WorkoutConverter.toMRC(watts)).toThrow('Set your FTP')
    expect(WorkoutConverter.toFIT(relative).length).toBeGreaterThan(0)
  })

  it('refuses trainer files for a workout without power targets', () => {
    const heartRateOnly = {
      title: 'HR',
      description: '',
      ftp: 250,
      steps: [{ type: 'Active' as const, durationSeconds: 60, heartRate: { value: 0.8 } }]
    }
    expect(() => WorkoutConverter.toERG(heartRateOnly)).toThrow('no power targets')
    expect(() => WorkoutConverter.toMRC(heartRateOnly)).toThrow('no power targets')
  })

  it('omits relative Garmin targets instead of assuming a threshold', () => {
    const payload = JSON.stringify(
      buildGarminTrainingPayload({
        title: 'Test',
        type: 'Ride',
        steps: [
          {
            type: 'Active',
            durationSeconds: 600,
            power: { value: 0.8, units: '%' },
            heartRate: { value: 0.8, units: 'LTHR' }
          }
        ]
      } as any)
    )

    expect(payload).not.toContain('200')
    expect(payload).not.toContain('128')
  })
})
