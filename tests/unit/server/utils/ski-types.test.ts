import { describe, expect, it } from 'vitest'
import { getSportSettingsForActivity } from '../../../../app/utils/sportSettings'
import { getWorkoutIcon, WORKOUT_ICONS } from '../../../../app/utils/activity-types'
import {
  normalizeGarminActivityType,
  normalizePolarSport,
  normalizeSnowSport
} from '../../../../server/utils/activity-mapping'
import { workoutTypeMatchesPlan } from '../../../../server/utils/planned-workout-linking'
import { recordedActivityTypes } from '../../../../shared/ski-types'
import { buildWorkoutAnalysisFacts } from '../../../../server/utils/workout-analysis-facts'
import { isWorkoutEligibleForAutomaticInsights } from '../../../../server/utils/automatic-workout-insights'
import { normalizeStravaActivity } from '../../../../server/utils/strava'

describe('skiing types (CW-1189)', () => {
  it.each(['NordicSki', 'AlpineSki', 'BackcountrySki', 'RollerSki', 'Snowboard'])(
    'keeps %s from Strava, with an icon and automatic analysis',
    (sport) => {
      const workout = normalizeStravaActivity(
        { id: 1, sport_type: sport, start_date: '2026-01-10T10:00:00Z' } as any,
        'athlete'
      )
      expect(workout.type).toBe(sport)
      expect(WORKOUT_ICONS).toHaveProperty(sport)
      expect(isWorkoutEligibleForAutomaticInsights(sport)).toBe(true)
    }
  )

  it.each([
    ['CROSS_COUNTRY_SKIING_WS', 'NordicSki'],
    ['SKATE_SKIING_WS', 'NordicSki'],
    ['RESORT_SKIING_SNOWBOARDING_WS', 'AlpineSki'],
    ['BACKCOUNTRY_SKIING', 'BackcountrySki'],
    ['BACKCOUNTRY_SNOWBOARDING', 'Snowboard'],
    ['WATERSKIING', 'Other'],
    ['SKATEBOARDING', 'Other']
  ])('maps the Garmin type %s to %s', (garmin, type) => {
    expect(normalizeGarminActivityType(garmin)).toBe(type)
  })

  it('maps other providers', () => {
    expect(normalizePolarSport('OTHER', 'CROSS-COUNTRY_SKIING')).toBe('NordicSki')
    expect(normalizePolarSport('OTHER', 'DOWNHILL_SKIING')).toBe('AlpineSki')
    expect(normalizeSnowSport('crossCountrySkiing')).toBe('NordicSki')
    expect(normalizeSnowSport('rope_skipping')).toBeNull()
  })

  it.each(['nordicski', 'alpineski', 'backcountryski', 'rollerski', 'virtualski', 'snowboard'])(
    'matches a Ski plan with %s, both ways',
    (type) => {
      expect(workoutTypeMatchesPlan(type, 'ski')).toBe(true)
      expect(workoutTypeMatchesPlan('ski', type)).toBe(true)
    }
  )

  it('does not match two different skiing types, or Ski with another sport', () => {
    expect(workoutTypeMatchesPlan('nordicski', 'alpineski')).toBe(false)
    expect(workoutTypeMatchesPlan('snowboard', 'nordicski')).toBe(false)
    expect(workoutTypeMatchesPlan('ski', 'run')).toBe(false)
    expect(workoutTypeMatchesPlan('run', 'ski')).toBe(false)
  })

  it('looks up older Ski rows for a specific type, but no other specific type', () => {
    expect(recordedActivityTypes('Snowboard')).toEqual(['Snowboard', 'Ski'])
    expect(recordedActivityTypes('Ski')).toContain('NordicSki')
    expect(recordedActivityTypes('Ride')).toEqual(['Ride'])
  })

  it('analyzes a snowboard session as it did when it was stored as Ski', () => {
    const facts = buildWorkoutAnalysisFacts({
      workout: { type: 'Snowboard', durationSec: 3600 }
    } as any)
    expect(facts.subjective.impactProfile).toBe('low')
  })

  it('shows an older Ski workout and matches it with a ski profile', () => {
    const profiles = [
      { id: 'default', isDefault: true, types: [] },
      { id: 'nordic', isDefault: false, types: ['NordicSki'] }
    ]
    expect(getWorkoutIcon('Ski')).toBe(getWorkoutIcon('NordicSki'))
    expect(WORKOUT_ICONS).not.toHaveProperty('Ski')
    expect(getSportSettingsForActivity(profiles, 'Ski').id).toBe('nordic')
  })
})
