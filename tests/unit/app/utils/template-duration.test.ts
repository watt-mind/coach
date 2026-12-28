import { it, expect } from 'vitest'
import {
  matchesTemplateDuration,
  matchesTemplateSearch,
  matchesTemplateType
} from '../../../../app/utils/template-steps'
it('puts an exact hour in the 60m+ range only', () => {
  expect([3599, 3600, 3601].filter((n) => matchesTemplateDuration(n, 'long'))).toEqual([3600, 3601])
  expect(matchesTemplateDuration(3600, 'medium')).toBe(false)
})

it('finds a template by its tags and its type under either name', () => {
  const template = { title: 'Session', type: 'Gym', category: null, tags: ['Base42'] }
  expect(matchesTemplateType(template.type, 'WeightTraining')).toBe(true)
  expect(matchesTemplateType('Ride', 'WeightTraining')).toBe(false)
  expect(matchesTemplateSearch(template, 'base42')).toBe(true)
  expect(matchesTemplateSearch(template, 'intervals')).toBe(false)
})

it('finds the variants of a sport under Ride and Run, but no walks or hikes (CW-1505)', () => {
  const types = ['VirtualRide', 'GravelRide', 'TrailRun', 'VirtualRun', 'Walk', 'Hike']
  expect(types.filter((type) => matchesTemplateType(type, 'Ride'))).toEqual(types.slice(0, 2))
  expect(types.filter((type) => matchesTemplateType(type, 'Run'))).toEqual(types.slice(2, 4))
})
