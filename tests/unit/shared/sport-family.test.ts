import { describe, expect, it } from 'vitest'
import { sportFamily, sportProfileMatches } from '../../../shared/sport-family'
import { workoutTypeMatchesPlan } from '../../../server/utils/planned-workout-linking'
import { getSportSettingsForActivity } from '../../../app/utils/sportSettings'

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
    ['gravelride', 'ride']
  ])('matches a %s activity with a planned %s', (workout, plan) => {
    expect(workoutTypeMatchesPlan(workout, plan)).toBe(true)
  })

  it.each([
    ['cycling', 'run'],
    ['swimming', 'ride'],
    ['training', 'ride']
  ])('keeps a %s activity from a planned %s', (workout, plan) => {
    expect(workoutTypeMatchesPlan(workout, plan)).toBe(false)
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
