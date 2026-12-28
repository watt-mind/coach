import { expect, it } from 'vitest'
import { swimStepCues } from './swim-step-cues'

it('leaves out only the cues that the text names', () => {
  expect(swimStepCues({ stroke: 'IM' }, 'Improve the catch')).toBe('IM')
  expect(swimStepCues({ stroke: 'Free', equipment: ['Fins'] }, 'Freestyle with fins')).toBe('')
  expect(swimStepCues({ stroke: 'Back' }, '4 x backstroke')).toBe('')
  expect(swimStepCues({ stroke: 'Kick' }, 'Kicking')).toBe('')
})
