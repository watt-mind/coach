import { describe, expect, it } from 'vitest'
import { resolveWorkoutChartSportSettings } from '../../../../app/utils/workoutChartContext'

const settings = {
  ftp: 300,
  lthr: 170,
  powerZones: [{ name: 'Z2', min: 168, max: 225 }],
  hrZones: [{ name: 'Z2', min: 119, max: 136 }]
}

const generated = (extra: Record<string, unknown> = {}) => ({
  type: 'Ride',
  structuredWorkout: { steps: [] },
  lastGenerationSettingsSnapshot: {
    thresholds: { ftp: 260, lthr: 160 },
    zones: { power: [], heartRate: [] },
    ...extra
  }
})

describe('resolveWorkoutChartSportSettings', () => {
  it('takes the captured thresholds where no zones were captured, as the exports do', () => {
    const result = resolveWorkoutChartSportSettings(generated(), settings)

    expect(result).toMatchObject({ ftp: 260, lthr: 160 })
    // Zones keep their shares of the threshold
    expect(result.powerZones).toEqual([{ name: 'Z2', min: 146, max: 195 }])
    expect(result.hrZones).toEqual([{ name: 'Z2', min: 112, max: 128 }])
  })

  it('takes no captured cycling FTP for another sport', () => {
    const power = [{ name: 'Z2', min: 146, max: 195 }]
    for (const zones of [{ power: [] }, { power }]) {
      const workout = { ...generated({ profile: { isDefault: true }, zones }), type: 'Run' }

      expect(resolveWorkoutChartSportSettings(workout, settings)).toMatchObject({
        ftp: 300,
        powerZones: settings.powerZones
      })
    }
  })
})
