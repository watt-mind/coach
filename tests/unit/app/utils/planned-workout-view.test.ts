import { expect, it } from 'vitest'
import { plannedWorkoutView } from '../../../../app/utils/planned-workout-view'

const steps = { steps: [{ durationSeconds: 60 }] }

it.each([
  ['WeightTraining', null, 'strength'],
  ['Yoga', { exercises: [{ name: 'Plank' }] }, 'strength'],
  ['TrailRun', steps, 'run'],
  ['Walk', steps, 'run'],
  ['Swim', steps, 'swim'],
  ['VirtualRide', steps, 'ride'],
  [null, null, 'ride']
])('shows %s with %o as %s', (type, structure, view) => {
  expect(plannedWorkoutView(type, structure)).toBe(view)
})
