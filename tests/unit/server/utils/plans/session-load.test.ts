import { expect, it } from 'vitest'
import { sessionLoad } from '../../../../../server/utils/plans/session-load'

it('takes an unknown planned load by its duration, and a stated 0 as it is (CW-1519)', () => {
  expect(sessionLoad({ durationSec: 7200, tss: null }).budgetTss).toBe(100)
  expect(sessionLoad({ durationSec: 7200, tss: 0 }).budgetTss).toBe(0)
  expect(sessionLoad({ durationSec: null, tss: null }).budgetTss).toBe(0)
})
