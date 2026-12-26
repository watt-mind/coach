import { describe, expect, it } from 'vitest'
import { repairedFitType } from '../../../../cli/backfill/fit-sports'
import { normalizeFitSport } from '../../../../server/utils/activity-mapping'
import { deduplicationService } from '../../../../server/utils/services/deduplicationService'

describe('normalizeFitSport', () => {
  it.each([
    ['running', 'generic', 'Run'],
    ['running', 'trail', 'TrailRun'],
    ['running', 'treadmill', 'Run'],
    ['cycling', 'road', 'Ride'],
    ['cycling', 'indoor_cycling', 'VirtualRide'],
    ['cycling', 'gravel_cycling', 'GravelRide'],
    ['cycling', 'mountain', 'MountainBikeRide'],
    ['swimming', 'lap_swimming', 'Swim'],
    ['training', 'strength_training', 'WeightTraining'],
    ['training', undefined, 'Workout'],
    ['fitness_equipment', 'indoor_rowing', 'Rowing'],
    ['walking', undefined, 'Walk'],
    ['hiking', undefined, 'Hike'],
    ['cross_country_skiing', 'skate_skiing', 'NordicSki'],
    ['alpine_skiing', 'backcountry', 'BackcountrySki'],
    ['Activity', undefined, 'Other'],
    ['kitesurfing', undefined, 'Kitesurf'],
    ['horseback_riding', undefined, 'Horseback Riding'],
    ['transition', undefined, 'Other'],
    ['255', undefined, 'Other'],
    [undefined, undefined, 'Other']
  ])('%s, %s is %s', (sport, subSport, type) => {
    expect(normalizeFitSport(sport, subSport)).toBe(type)
  })
})

describe('repairedFitType', () => {
  const file = (sport: string, subSport?: string) => ({ sessionSummary: { sport, subSport } })

  it('names old uploads as new ones', () => {
    expect(repairedFitType('Running', file('running', 'trail'))).toBe('TrailRun')
    expect(repairedFitType('Cycling', file('cycling', 'spin'))).toBe('VirtualRide')
    expect(repairedFitType('Training', file('training', 'strength_training'))).toBe(
      'WeightTraining'
    )
  })

  it('goes by the stored type without a file summary', () => {
    expect(repairedFitType('Swimming', undefined)).toBe('Swim')
  })

  it('leaves types alone that the import did not write, and names unmapped ones', () => {
    expect(repairedFitType('Run', file('running'))).toBeNull()
    expect(repairedFitType('Gym', file('training'))).toBeNull()
    expect(repairedFitType('Tennis', file('tennis'))).toBeNull()
    expect(repairedFitType('Disc_golf', file('disc_golf'))).toBe('Disc Golf')
    expect(repairedFitType('Other', file('sailing'))).toBe('Sailing')
    expect(repairedFitType('Other', file('generic'))).toBeNull()
  })
})

it.each([
  ['Running', 'Run'],
  ['Running', 'TrailRun'],
  ['Cycling', 'VirtualRide'],
  ['Swimming', 'Swim'],
  ['Training', 'WeightTraining'],
  ['WeightTraining', 'Gym']
])('merges copies stored as %s and %s', (a, b) => {
  expect(deduplicationService.areTypesSimilar(a, b)).toBe(true)
})
