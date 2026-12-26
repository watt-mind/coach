import { expect, it } from 'vitest'
import { raceTypesOfGoal } from '../../../shared/race-types'

it.each([
  ['its races, not the type once stored on it', [{ subType: 'Marathon' }], ['Marathon']],
  ['nothing when its race has no type', [{ subType: null }], []],
  ['the stored type when it has no races', [], ['Criterium']]
])('takes the race types of a goal from %s', (_name, events, expected) => {
  expect(raceTypesOfGoal({ eventType: 'Criterium', events })).toEqual(expected)
})
