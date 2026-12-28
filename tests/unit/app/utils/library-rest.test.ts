import { expect, it } from 'vitest'
import { mapLibraryExerciseToWorkoutStep } from '../../../../app/utils/strengthExerciseLibrary'
it('keeps a rest override on its own set and supports legacy rest', () => {
  const old = { id: 'x', title: 'Squat', rest: '180s' }
  expect(mapLibraryExerciseToWorkoutStep(old).defaultRest).toBe('180s')
  const step = mapLibraryExerciseToWorkoutStep({
    ...old,
    setRows: [
      { index: 1, id: '1', restOverride: '180s' },
      { index: 2, id: '2' }
    ]
  })
  expect(step.defaultRest).toBeFalsy()
  expect(step.setRows[0]?.restOverride).toBe('180s')
})
