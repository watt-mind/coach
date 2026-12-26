import { it, expect } from 'vitest'
import { matchesTemplateDuration } from '../../../../app/utils/template-steps'
it('puts an exact hour in the 60m+ range only', () => {
  expect([3599, 3600, 3601].filter((n) => matchesTemplateDuration(n, 'long'))).toEqual([3600, 3601])
  expect(matchesTemplateDuration(3600, 'medium')).toBe(false)
})
