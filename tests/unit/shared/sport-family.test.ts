import { describe, expect, it } from 'vitest'
import { withIndoorFtp } from '../../../shared/indoor-ftp'
import {
  findSportProfile,
  SPORT_TYPE_GROUPS,
  performanceSportTypes,
  selectableSports,
  sportFamily,
  sportProfileMatches,
  sportSearchFilter,
  sportTypeFilter
} from '../../../shared/sport-family'
import { workoutTypeMatchesPlan } from '../../../server/utils/planned-workout-linking'
import { getPreferredMetric, getSportSettingsForActivity } from '../../../app/utils/sportSettings'

const fallback = { id: 'default', isDefault: true, types: [] }
const road = { id: 'road', types: ['Ride', 'VirtualRide'] }
const gravel = { id: 'gravel', types: ['GravelRide'] }
const run = { id: 'run', types: ['Run'] }
const trail = { id: 'trail', types: ['TrailRun'] }
const all = [fallback, gravel, road, trail, run]
const profileFor = (type: string, settings: any[] = all) =>
  getSportSettingsForActivity(settings, type)?.id

describe('sport family', () => {
  it.each([
    ['cycling', 'ride'],
    ['swimming', 'swim'],
    ['running', 'virtualrun'],
    ['gravelride', 'ride'],
    ['gym', 'weighttraining'],
    ['weighttraining', 'strength'],
    ['row', 'rowing'],
    ['virtualrow', 'rowing']
  ])('matches a %s activity with a planned %s', (workout, plan) => {
    expect(workoutTypeMatchesPlan(workout, plan)).toBe(true)
  })

  it.each([
    ['cycling', 'run'],
    ['swimming', 'ride'],
    ['training', 'ride'],
    ['workout', 'weighttraining'],
    ['yoga', 'gym'],
    ['gym', 'rowing']
  ])('keeps a %s activity from a planned %s', (workout, plan) => {
    expect(workoutTypeMatchesPlan(workout, plan)).toBe(false)
  })

  it('searches a sport by all of its names, and tennis without table tennis', () => {
    const word = (contains: string) => ({ type: { contains, mode: 'insensitive' } })
    expect(sportSearchFilter('Rowing')).toEqual({ OR: [word('row')] })
    expect(sportSearchFilter('WeightTraining')).toEqual({
      OR: ['gym', 'weight', 'strength', 'resistance'].map(word)
    })
    expect(sportSearchFilter('Tennis')).toEqual({ ...word('tennis'), NOT: word('table') })
    expect(sportSearchFilter('TableTennis')).toEqual(word('TableTennis'))
    expect(sportSearchFilter('GravelRide')).toEqual(word('GravelRide'))
  })

  it('does not take motorcycling for cycling', () => {
    expect(sportFamily('Motorcycling')).toBeNull()
  })

  it.each([
    ['Cycling', 'road'],
    ['Ride', 'road'],
    ['GravelRide', 'gravel'],
    ['MountainBikeRide', 'road'],
    ['Running', 'run'],
    ['TrailRun', 'trail'],
    ['Swimming', 'default']
  ])('uses for %s the %s profile', (type, expected) => {
    expect(profileFor(type)).toBe(expected)
  })

  it('uses the plain profile for a trail run without one of its own', () => {
    expect(profileFor('TrailRun', [fallback, run])).toBe('run')
  })

  it('uses no running, walking or cycling profile for adaptive sports', () => {
    const profiles = [fallback, run, { id: 'walk', types: ['Walk'] }]
    expect(profileFor('WheelchairRun', profiles)).toBe('default')
    expect(profileFor('WheelchairWalk', profiles)).toBe('default')
    const own = { id: 'wheelchair', types: ['Wheelchair'] }
    expect(profileFor('WheelchairRun', [...profiles, own])).toBe('wheelchair')
  })

  it('prefers the profile with thresholds when several list the sport', () => {
    const empty = { id: 'empty', types: ['Ride'], ftp: null, lthr: null }
    const filled = { id: 'filled', types: ['Ride'], ftp: 250, lthr: null }
    expect(profileFor('Ride', [fallback, empty, filled])).toBe('filled')
  })

  it('lists no default profile', () => {
    expect(sportProfileMatches([fallback], 'Ride')).toEqual([])
  })
})

it('links old weight training imports to gym sessions', () => {
  expect(workoutTypeMatchesPlan('weighttraining', 'gym')).toBe(true)
  expect(workoutTypeMatchesPlan('gym', 'weighttraining')).toBe(true)
})

describe('sport selector', () => {
  it('offers rowing once and finds it under its former name too', () => {
    expect(selectableSports(['Rowing', 'Run', 'Row'])).toEqual(['Rowing', 'Run'])
    expect(selectableSports(['Row'])).toEqual(['Rowing'])
    // Else the runs of this athlete could only be chosen one spelling at a time
    expect(selectableSports(['Treadmill', 'Running'])).toEqual(['Run', 'Treadmill', 'Running'])
    expect(sportTypeFilter('Rowing')).toEqual({
      type: { in: expect.arrayContaining(['Rowing', 'Row', 'Indoorrowing']) }
    })
    expect(sportTypeFilter('Run')).toEqual({
      type: {
        in: expect.arrayContaining([
          'Run',
          'Running',
          'Treadmill',
          'Treadmillrunning',
          'TrailRun',
          'Trailrunning',
          'VirtualRun'
        ])
      }
    })
    expect(sportTypeFilter('VirtualRun')).toEqual({ type: 'VirtualRun' })
    expect(sportTypeFilter('all')).toBeUndefined()
  })
})

it('does not give a wheelchair run the running profile through a partial match', () => {
  expect(profileFor('WheelchairPushRun')).toBe('default')
  expect(profileFor('WheelchairPushRun', [...all, { id: 'chair', types: ['Wheelchair'] }])).toBe(
    'chair'
  )
})

it('prefers a pace threshold over an empty profile for the same sport', () => {
  const pace = { id: 'pace', types: ['Run'], thresholdPace: 3.5 }
  expect(profileFor('TrailRun', [fallback, run, pace])).toBe('pace')
})

it('uses a strength profile across gym and weight training spellings', () => {
  const gym = { id: 'gym', types: ['WeightTraining'], lthr: 155 }
  expect(profileFor('Gym', [fallback, gym])).toBe('gym')
  expect(profileFor('Strength Training', [fallback, gym])).toBe('gym')
})

it('includes open water sessions in the swim selector and its charts', () => {
  expect(selectableSports(['OpenWaterSwim'])).toEqual(['Swim', 'OpenWaterSwim'])
  expect(sportTypeFilter('Swim')).toEqual({
    type: {
      in: expect.arrayContaining([
        'Swim',
        'Swimming',
        'Lapswimming',
        'Openwaterswimming',
        'OpenWaterSwim'
      ])
    }
  })
  expect(sportTypeFilter('OpenWaterSwim')).toEqual({ type: 'OpenWaterSwim' })
})

it.each([
  ['Run', { thresholdPace: 3.2 }, { ftp: 250, lthr: 165 }],
  ['Ride', { thresholdPace: 3.2 }, { ftp: 250 }],
  ['Strength', { lthr: 160, createdAt: '2025-02-01' }, { lthr: 165, createdAt: '2025-01-01' }]
] as const)('chooses the same %s thresholds in either row order', (type, first, second) => {
  const a = { id: 'a', types: [type], ...first }
  const b = { id: 'b', types: [type], ...second }
  expect(profileFor(type, [a, b])).toBe('b')
  expect(profileFor(type, [b, a])).toBe('b')
})

it('breaks a tie between equally old strength profiles by id', () => {
  const a = { id: 'a', types: ['Strength'], lthr: 162, createdAt: new Date(0) }
  const b = { ...a, id: 'b' }
  expect(profileFor('Strength', [b, a])).toBe('a')
  expect(profileFor('Strength', [a, b])).toBe('a')
})

it('uses run thresholds for an empty trail profile and keeps specific trail thresholds', () => {
  const running = { ...run, thresholdPace: 3.5, lthr: 163 }
  expect(profileFor('TrailRun', [trail, running])).toBe('run')
  expect(profileFor('TrailRun', [running, { ...trail, thresholdPace: 3 }])).toBe('trail')
  expect(profileFor('TrailRun', [trail, { ...road, ftp: 250 }])).toBe('trail')
})

it('retains the trail profile, filling only missing thresholds and compatible zones', () => {
  const running = {
    ...run,
    thresholdPace: 3.5,
    maxHr: 183,
    lthr: 163,
    ftp: 285,
    paceZones: [{ min: 2, max: 3 }],
    hrZones: [{ min: 130, max: 150 }],
    powerZones: [{ min: 170, max: 215 }]
  }
  const custom = {
    ...trail,
    maxHr: 195,
    hrZones: [{ name: 'Z2', min: 125, max: 140 }],
    targetPolicy: { primaryMetric: 'heartRate', strictPrimary: true }
  }
  const selected = getSportSettingsForActivity([running, custom], 'TrailRun')
  expect(selected).toMatchObject({
    ...custom,
    thresholdPace: 3.5,
    lthr: 163,
    paceZones: running.paceZones,
    ftp: 285
  })
  expect(getPreferredMetric(selected, { hasPace: true, hasHr: true, hasPower: true })).toBe('hr')
  expect(custom).not.toHaveProperty('thresholdPace')
  const own = { ...trail, ftp: 250, maxHr: 195, thresholdPace: 3 }
  const mixed = getSportSettingsForActivity([own, running], 'TrailRun')
  expect(mixed.lthr).toBe(163)
  expect(mixed.powerZones).toBeUndefined()
  expect(mixed.hrZones).toBeUndefined()
  expect(mixed.paceZones).toBeUndefined()
})

it('uses normal zones for recorded virtual rides and scales them only for planning', () => {
  const indoor = {
    id: 'trainer',
    types: ['VirtualRide'],
    ftp: 260,
    indoorFtp: 240,
    powerZones: [{ min: 130, max: 260 }]
  }
  const recorded = getSportSettingsForActivity([indoor], 'VirtualRide')
  expect(recorded).toEqual(indoor)
  expect(withIndoorFtp(recorded, 'VirtualRide')).toMatchObject({
    id: 'trainer',
    ftp: 240,
    powerZones: [{ min: 120, max: 240 }]
  })
})

it('plans with only the FTP and zones of the matched ride profile', () => {
  const bike = { types: ['Ride'], ftp: 260, indoorFtp: 210, lthr: 165 }
  for (const own of [
    { types: ['VirtualRide'], ftp: 245 },
    { types: ['VirtualRide'], indoorFtp: 240, powerZones: [{ min: 130, max: 195 }] },
    { types: ['GravelRide'], lthr: 155 },
    { types: ['MountainBikeRide'] }
  ]) {
    const type = own.types[0]!
    const selected = getSportSettingsForActivity([bike, own], type)
    expect(selected).toEqual(own)
    expect(withIndoorFtp(selected, type).ftp).toBe(own.indoorFtp ?? own.ftp)
    expect(withIndoorFtp(selected, type).powerZones).toEqual(own.powerZones)
  }
})

it('fills missing trail thresholds without changing custom zones', () => {
  const own = {
    ...trail,
    powerZones: [{ min: 125, max: 200 }],
    paceZones: [{ min: 2, max: 3 }],
    hrZones: [{ min: 125, max: 140 }]
  }
  const family = { ...run, ftp: 300, indoorFtp: 250, thresholdPace: 4, lthr: 170 }
  const selected = getSportSettingsForActivity([own, family], 'TrailRun')
  expect(selected).toEqual({ ...own, ftp: 300, thresholdPace: 4, lthr: 170 })
})

it.each([
  ...SPORT_TYPE_GROUPS.Ride,
  'Cycling',
  'Indoor Cycling',
  'Virtual Cycling',
  'Bike',
  'MTB',
  'Gravel',
  'Mountain Bike',
  'Indoor Riding',
  'Spinning'
])('matches the original cycling profile rule for generated %s profiles', (type) => {
  const variants = [
    {},
    { ftp: null, lthr: null },
    { ftp: 0 },
    { indoorFtp: 230, powerZones: [{ min: 130, max: 195 }] },
    { lthr: 165 },
    { ftp: 245 },
    { ftp: 260, lthr: 170, indoorFtp: 220 }
  ]
  const ride = { id: 'ride', types: ['Ride'], ftp: 270, indoorFtp: 235 }
  const partial = { id: 'partial', types: [type.slice(0, 3)], lthr: 155 }
  const otherDefault = { ...fallback, id: 'other', ftp: 265 }
  for (const first of variants) {
    for (const second of variants) {
      const a = { id: 'a', types: [type], ...first }
      const b = { id: 'b', types: [type, 'Ride'], ...second }
      const base = [fallback, otherDefault, partial]
      const sets: {
        types: string[]
        ftp?: number | null
        lthr?: number | null
        isDefault?: boolean
      }[][] = [
        [a, b, ride, ...base],
        [b, a, ride, ...base],
        [a, ride, ...base],
        [ride, ...base],
        base,
        [fallback, otherDefault],
        []
      ]
      for (const rows of sets) {
        const own = rows.filter((row) => !row.isDefault)
        const exact = own.filter((row) => row.types.includes(type))
        const family = ['Indoor Riding', 'Spinning'].includes(type)
          ? []
          : own.filter((row) => row.types.includes('Ride'))
        const matches = exact.length
          ? exact
          : family.length
            ? family
            : own.filter((row) => row.types.some((word) => type.includes(word)))
        const expected =
          matches.find((row) => row.ftp != null || row.lthr != null) ??
          matches[0] ??
          rows.find((row) => row.isDefault) ??
          null
        expect(findSportProfile(rows, type)).toBe(expected)
        expect(getSportSettingsForActivity(rows, type)).toBe(expected)
      }
    }
  }
})

describe('spellings of a sport in database filters (CW-1596)', () => {
  it.each([
    ['Ride', ['MountainBiking', 'mountain_biking', 'IndoorCycling', 'E-Bike', 'GRAVEL_CYCLING']],
    ['Run', ['TrailRunning', 'Trail Running', 'trail_running', 'run']],
    ['Swim', ['OpenWaterSwimming', 'lap_swimming', 'Open Water Swim']]
  ])('finds what counts as %s', (sport, spellings) => {
    expect(spellings.map(sportFamily)).toEqual(spellings.map(() => sport))
    expect(performanceSportTypes(sport)).toEqual(expect.arrayContaining(spellings))
    expect(selectableSports(spellings)[0]).toBe(sport)
  })

  it('lists no spelling of another sport', () => {
    for (const sport of ['Ride', 'Run', 'Swim', 'Rowing']) {
      const families = new Set(performanceSportTypes(sport).map(sportFamily))
      expect([...families]).toEqual([sport])
    }
  })
})

it.each([
  ['Walk', 'Nordic Walking'],
  ['Rowing', 'VirtualRow'],
  ['Hike', 'Hiking'],
  ['WeightTraining', 'Gym'],
  ['Wheelchair', 'WheelchairPushRun'],
  ['Handcycle', 'HandCycling']
])('includes imported %s sessions in the Performance selector and charts', (sport, recorded) => {
  expect(selectableSports([recorded])).toContain(sport)
  expect(performanceSportTypes(sport)).toContain(recorded)
  expect(sportTypeFilter(sport)).toEqual({
    type: { in: expect.arrayContaining([sport, recorded]) }
  })
  expect(performanceSportTypes(sport)).not.toContain('Run')
})
