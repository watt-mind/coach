import { describe, expect, it } from 'vitest'
import { mergeSavedSportSettings, sportSettingsChanges } from '../../../../app/utils/sportSettings'

const zones = [
  { name: 'Z1', min: 0, max: 100 },
  { name: 'Z2', min: 100, max: 200 }
]
const ride = { id: 'ride', name: 'Ride', types: ['Ride'], ftp: 250, lthr: null, powerZones: zones }
const run = { id: 'run', name: 'Run', types: ['Run'], ftp: null, paceZones: null }

describe('sportSettingsChanges (CW-1346)', () => {
  it('sends only the edited fields of the edited profile', () => {
    expect(sportSettingsChanges([ride, run], [{ ...ride, name: 'Road' }, run])).toEqual([
      { id: 'ride', name: 'Road' }
    ])
  })

  it('sends cleared values and reordered zones, but no empty list for a missing one', () => {
    const edited = [
      { ...ride, ftp: null, powerZones: [...zones].reverse() },
      { ...run, paceZones: [] }
    ]
    expect(sportSettingsChanges([ride, run], edited)).toEqual([
      { id: 'ride', ftp: null, powerZones: [zones[1], zones[0]] }
    ])
  })

  it('sends an emptied number field as no value, also of a new profile', () => {
    const added = { name: 'Swim', types: ['Swim'], ftp: '' }
    expect(sportSettingsChanges([ride], [{ ...ride, ftp: '', lthr: '' }, added])).toEqual([
      { id: 'ride', ftp: null },
      { ...added, ftp: null }
    ])
  })

  it('sends a new profile whole', () => {
    const added = { name: 'Swim', types: ['Swim'], externalId: 'manual_1' }
    expect(sportSettingsChanges([ride], [ride, added])).toEqual([added])
  })
})

it('puts the saved profiles back in their places, new ones with their id', () => {
  const added = { name: 'Swim', externalId: 'manual_1' }
  const saved = [
    { ...added, id: 'swim' },
    { ...ride, ftp: 280 }
  ]
  expect(mergeSavedSportSettings([ride, run, added], saved)).toEqual([saved[1], run, saved[0]])
})
