import { describe, expect, it } from 'vitest'
import {
  getCanonicalActivityType,
  getWorkoutIcon,
  reportActivityTypes,
  WORKOUT_ICONS
} from '../../../../app/utils/activity-types'
import {
  normalizeFitSport,
  normalizeGarminActivityType,
  normalizeWahooSport,
  normalizeWhoopSport
} from '../../../../server/utils/activity-mapping'
import { estimateWorkoutCalories } from '../../../../server/utils/nutrition-domain/energy'
import { sportCategory } from '../../../../server/utils/services/pbDetectionService'
import { normalizeStravaSportType } from '../../../../server/utils/strava'
import { toIntensityFactorFromTarget } from '../../../../server/utils/structured-workout-persistence'
import { resolveWorkoutExportContext } from '../../../../server/utils/workout-export-settings'
import { canDetectFtp, usesGeneralFtp } from '../../../../server/utils/workout-ftp'
import { parseSportRecordType, sportRecordType } from '../../../../shared/personal-best-types'
import { getWorkoutFamily } from '../../../../shared/cadence'
import { planSportsOf, textSessionRule } from '../../../../shared/plan-sports'
import { sportFamily } from '../../../../shared/sport-family'

describe('wheelchair and handcycle keep their identity', () => {
  it('maps the sports of the providers', () => {
    expect(normalizeFitSport('wheelchair_push_run')).toBe('Wheelchair')
    expect(normalizeFitSport('wheelchair_push_walk')).toBe('Wheelchair')
    expect(normalizeFitSport('cycling', 'hand_cycling')).toBe('Handcycle')
    expect(normalizeFitSport('training', 'indoor_wheelchair_run')).toBe('Wheelchair')
    expect(normalizeWhoopSport(105)).toBe('Wheelchair')
    expect(normalizeWahooSport(70)).toBe('Handcycle')
    expect(normalizeGarminActivityType('WHEELCHAIR_PUSH_RUN')).toBe('Wheelchair')
    expect(normalizeGarminActivityType('INDOOR_HAND_CYCLING')).toBe('Handcycle')
  })

  it.each(['Wheelchair', 'Handcycle'])('treats %s as a sport of its own', (type) => {
    expect(WORKOUT_ICONS).toHaveProperty(type)
    expect(getWorkoutIcon(type)).toBe(WORKOUT_ICONS[type])
    expect(sportFamily(type)).toBeNull()
    expect(usesGeneralFtp(type)).toBe(false)
    expect(['RUN', 'CYCLE']).not.toContain(sportCategory(type))
    const record = sportRecordType('POWER_20M', sportCategory(type))
    expect(parseSportRecordType(record)).toEqual({
      sport: sportCategory(type),
      baseType: 'POWER_20M'
    })
  })
})

describe('recognized sports', () => {
  it('keeps them on import', () => {
    for (const sport of ['Soccer', 'Elliptical', 'StairStepper', 'Rowing', 'Handcycle']) {
      expect(normalizeStravaSportType(sport)).toBe(sport)
    }
    expect(normalizeGarminActivityType('TENNIS')).toBe('Tennis')
    expect(normalizeGarminActivityType('SOCCER')).toBe('Soccer')
    expect(normalizeGarminActivityType('AMERICAN_FOOTBALL')).toBe('Football')
  })

  it('finds rowing that was stored as Row', () => {
    expect(getCanonicalActivityType('Row')).toBe('Rowing')
    expect(reportActivityTypes('Rowing')).toContain('Row')
  })

  it.each([
    ['Walking', 'Walk'],
    ['Hiking', 'Hike']
  ])('costs %s like %s', (alias, type) => {
    const cost = (sport: string) =>
      estimateWorkoutCalories(
        { ftp: 250, weight: 70 },
        { type: sport, intensity: 0.6, durationHours: 1 }
      )
    expect(cost(alias)).toBe(cost(type))
  })
})

describe('thresholds of other sports', () => {
  const refs = { ftp: 0, lthr: 0, maxHr: 0, thresholdPace: 0 }

  it.each(['mps', 'kmh'])('rates no speed in %s without a threshold', (units) => {
    expect(toIntensityFactorFromTarget({ value: 1.5, units }, 'pace', refs)).toBeNull()
  })

  it.each(['Rowing', 'Handcycle'])('hands no cycling FTP to the export of a %s workout', (type) => {
    const context = resolveWorkoutExportContext({
      type,
      workout: {
        type,
        lastGenerationSettingsSnapshot: { profile: { isDefault: true }, thresholds: { ftp: 250 } }
      }
    })
    expect(context.ftp).toBeNull()
    expect((context.generationSettingsSnapshot as any).thresholds.ftp).toBeNull()
  })
})

describe('sports of a plan', () => {
  it.each([
    [['Walk'], ['Walk']],
    [['Rowing'], ['Rowing']],
    [
      ['WeightTraining', 'Yoga'],
      ['Gym', 'Yoga']
    ],
    [
      ['NordicSki', 'VirtualRide'],
      ['Ride', 'NordicSki']
    ],
    [['Triathlon'], ['Ride', 'Run', 'Swim']],
    [['Duathlon'], ['Ride', 'Run']],
    [['Aquabike'], ['Ride', 'Swim']],
    [['Aquathlon'], ['Run', 'Swim']],
    [['Swim-run'], ['Run', 'Swim']],
    [['Multisport'], ['Ride', 'Run', 'Swim']],
    [['Kayaking'], ['Kayaking']]
  ])('keeps the chosen %j', (chosen, sports) => {
    expect(planSportsOf(chosen)).toEqual(sports)
  })

  it('asks for text sessions only for sports without targets of their own', () => {
    expect(textSessionRule(['Ride', 'Gym'])).toBe('')
    expect(textSessionRule(['Ride', 'Walk'])).toContain('Walk: write each session as text')
  })
})

it.each([
  ['Swimrun', false],
  ['Aquathlon', false],
  ['Aquabike', true]
])('does not give a whole %s recording a single-sport record', (type, hasRide) => {
  expect(getWorkoutFamily(type)).toBe('other')
  expect(sportCategory(type)).toBe('OTHER')
  expect(canDetectFtp(type, false)).toBe(false)
  expect(usesGeneralFtp(type)).toBe(hasRide)
})
