import { describe, expect, it } from 'vitest'

import { withIndoorFtp } from '../../../shared/indoor-ftp'
import { assessWorkoutSettingsStaleness } from '../../../shared/workout-settings-staleness'

const profile = {
  id: 'p',
  ftp: 250,
  indoorFtp: 200,
  powerZones: [{ name: 'Z2', min: 140, max: 190 }]
}

describe('indoor FTP', () => {
  it('is what an indoor ride is planned with, watt zones included', () => {
    const indoor = withIndoorFtp(profile, 'VirtualRide')

    expect(indoor.ftp).toBe(200)
    expect(indoor.powerZones).toEqual([{ name: 'Z2', min: 112, max: 152 }])
    expect(withIndoorFtp(indoor, 'VirtualRide')).toEqual(indoor)
  })

  it('leaves outdoor rides and other sports alone', () => {
    expect(withIndoorFtp(profile, 'Ride')).toBe(profile)
    expect(withIndoorFtp(profile, 'VirtualRun')).toBe(profile)
  })

  it('does not mark a workout made with it as out of date', () => {
    const result = assessWorkoutSettingsStaleness({
      workoutType: 'VirtualRide',
      lastGenerationSettingsSnapshot: {
        profile: { id: 'p' },
        thresholds: { ftp: 200 },
        zones: { power: [{ name: 'Z2', min: 112, max: 152 }] }
      },
      liveSportSettings: profile
    })

    expect(result.stale).toBe(false)
  })
})
