import { describe, expect, it } from 'vitest'

import { withIndoorFtp } from '../../../shared/indoor-ftp'
import { buildPowerZonesFromFtp } from '../../../shared/sport-zones'
import { resolveWorkoutChartSportSettings } from '../../../app/utils/workoutChartContext'
import { resolveWorkoutExportContext } from '../../../server/utils/workout-export-settings'
import { buildTemplateStructureWriteData } from '../../../server/utils/canonical-planned-workout-write'
import { findIndoorPlanFtp } from '../../../trigger/analyze-plan-adherence'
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

  it('does not mark it either when only the general FTP changed', () => {
    const profileFor = (ftp: number) => ({
      id: 'p',
      ftp,
      indoorFtp: 230,
      powerZones: buildPowerZonesFromFtp(ftp)
    })
    const before = withIndoorFtp(profileFor(250), 'VirtualRide')
    const assess = (liveSportSettings: any) =>
      assessWorkoutSettingsStaleness({
        workoutType: 'VirtualRide',
        lastGenerationSettingsSnapshot: {
          profile: { id: 'p' },
          thresholds: { ftp: 230 },
          zones: { power: before.powerZones }
        },
        liveSportSettings
      }).reasons

    expect(assess(profileFor(267))).toEqual([])
    const custom = profileFor(250)
    custom.powerZones[1]!.max += 10
    expect(assess(custom)).toEqual(['zones_changed'])
  })

  it('gives a chart and an export the same watts, whatever FTP the zones were captured with', () => {
    const zones = [{ name: 'Z2', min: 112, max: 152 }]
    const workout = (power: object) => ({
      type: 'VirtualRide',
      structuredWorkout: { steps: [], zoneProfileSnapshot: { power } }
    })
    for (const power of [
      { thresholdWatts: 250, ranges: profile.powerZones },
      { thresholdWatts: 200, ranges: zones }
    ]) {
      const chart = resolveWorkoutChartSportSettings(workout(power), profile)
      const sent = resolveWorkoutExportContext({
        workout: workout(power),
        liveSportSettings: profile
      })
      expect([chart.ftp, chart.powerZones]).toEqual([200, zones])
      expect([sent.ftp, sent.sportSettings?.powerZones]).toEqual([200, zones])
    }
  })

  it('rates steps in watts by the indoor FTP', () => {
    const rate = (workoutType: string) =>
      buildTemplateStructureWriteData({
        structure: {
          steps: [{ type: 'Active', durationSeconds: 3600, power: { value: 200, units: 'w' } }]
        },
        sportSettings: profile,
        workoutType
      }).data.tss
    expect(rate('VirtualRide')).toBe(100)
    expect(rate('Ride')).toBe(64)
  })

  it('compares a ride with the watts that its indoor plan showed', () => {
    const plan = { type: 'VirtualRide' }
    const old = { ...plan, lastGenerationSettingsSnapshot: { thresholds: { ftp: 250 } } }
    expect(findIndoorPlanFtp({ source: 'garmin', ftp: 250 }, plan, profile)).toBe(200)
    expect(findIndoorPlanFtp({ source: 'garmin', ftp: 250 }, old, profile)).toBe(250)
    expect(findIndoorPlanFtp({ source: 'intervals', ftp: 210 }, plan, profile)).toBeNull()
    expect(findIndoorPlanFtp({ source: 'garmin' }, { type: 'Ride' }, profile)).toBeNull()
  })

  it('keeps the threshold of an indoor plan after the indoor FTP was removed', () => {
    const plan = {
      type: 'VirtualRide',
      lastGenerationSettingsSnapshot: { thresholds: { ftp: 200 } }
    }
    const without = { ...profile, indoorFtp: null }
    expect(findIndoorPlanFtp({ source: 'garmin', ftp: 250 }, plan, without)).toBe(200)
    expect(
      findIndoorPlanFtp({ source: 'garmin', ftp: 250 }, { type: 'VirtualRide' }, without)
    ).toBeNull()
  })
})
