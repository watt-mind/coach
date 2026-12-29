import { describe, expect, it } from 'vitest'

import {
  destinationAllowsExport,
  getSupportLevel,
  isMovedToOtherSport,
  validateCanonicalForDestination
} from '../../../shared/workout-support-matrix'

describe('workout support matrix', () => {
  it('marks run pace as canonical for intervals exports', () => {
    expect(getSupportLevel('run', 'pace', 'intervals')).toBe('canonical')
    expect(destinationAllowsExport('canonical')).toBe(true)
  })

  it('rejects ride pace exports to device formats', () => {
    expect(getSupportLevel('ride', 'pace', 'zwo')).toBe('rejected')
    expect(destinationAllowsExport('rejected')).toBe(false)
  })

  it('flags unsupported targets during destination validation', () => {
    const issues = validateCanonicalForDestination(
      {
        steps: [{ duration: 600, pace: { metric: 'pace', kind: 'zone', zone: 2 } }]
      },
      'Ride',
      'zwo'
    )
    expect(issues.length).toBeGreaterThan(0)
    expect(issues[0]?.target).toBe('pace')
  })
})

describe('cues next to a target', () => {
  const ride = (step: Record<string, unknown>, destination: 'zwo' | 'fit' | 'mrc' | 'erg') =>
    validateCanonicalForDestination({ steps: [step] }, 'Ride', destination)
  const power = { value: 0.8, units: '%' }

  it.each(['zwo', 'fit', 'mrc', 'erg'] as const)('never block a %s download', (format) => {
    expect(ride({ power, cadence: 90, rpe: 6, name: 'Spin' }, format)).toEqual([])
  })

  it('allow a step with cadence alone only where there is an open step', () => {
    expect(ride({ cadence: 90 }, 'zwo')).toEqual([])
    expect(ride({ cadence: 90 }, 'fit')).toEqual([])
    expect(ride({ cadence: 90 }, 'mrc')).toHaveLength(1)
    expect(ride({ cadence: 90 }, 'erg')).toHaveLength(1)
    expect(ride({ rpe: 6 }, 'zwo')).toHaveLength(1)
  })

  it('do not hide an unsupported target', () => {
    expect(ride({ pace: { value: 3, units: 'm/s' }, cadence: 90 }, 'zwo')).not.toEqual([])
  })
})

it('drops sport-specific estimates when changing between distinct plan sports', () => {
  expect(isMovedToOtherSport('Rowing', 'NordicSki')).toBe(true)
  expect(isMovedToOtherSport('Run', 'Hike')).toBe(true)
  expect(isMovedToOtherSport('Walk', 'Run')).toBe(true)
  expect(isMovedToOtherSport('Wheelchair', 'Handcycle')).toBe(true)
  expect(isMovedToOtherSport('Run', 'TrailRun')).toBe(false)
  expect(isMovedToOtherSport('Gym', 'WeightTraining')).toBe(false)
})
