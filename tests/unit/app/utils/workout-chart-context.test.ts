import { describe, expect, it } from 'vitest'
import {
  chartUserFtp,
  resolveWorkoutChartSportSettings
} from '../../../../app/utils/workoutChartContext'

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

describe('a sport without an FTP of its own', () => {
  const run = {
    type: 'Run',
    structuredWorkout: {
      steps: [],
      zoneProfileSnapshot: { power: { thresholdWatts: 250, ranges: settings.powerZones } }
    }
  }

  it('takes no FTP from a cycling profile, as the exports do', () => {
    for (const profile of [{ isDefault: true }, { types: ['Ride', 'Run'] }]) {
      const result = resolveWorkoutChartSportSettings(run, { ...settings, ...profile })
      expect(result.ftp).toBe(0)
      // The chart is given what the dialog resolved
      expect(resolveWorkoutChartSportSettings(run, result).ftp).toBe(0)
    }
    expect(resolveWorkoutChartSportSettings(run, { ...settings, types: ['Run'] }).ftp).toBe(300)
    expect(
      resolveWorkoutChartSportSettings({ ...run, type: 'Ride' }, { ...settings, isDefault: true })
        .ftp
    ).toBe(300)
  })

  it('does not fall back to the general FTP of the athlete', () => {
    expect(chartUserFtp(run, 250)).toBeUndefined()
    expect(chartUserFtp({ type: 'Ride' }, 250)).toBe(250)
  })
})
