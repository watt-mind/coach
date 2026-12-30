import { expect, it, vi } from 'vitest'

import { weightGoalRule } from '../../../trigger/suggest-goals'

vi.mock('../../../trigger/init', () => ({}))
vi.mock('../../../server/utils/db', () => ({ prisma: {} }))

it('offers a weight loss goal only when the weight leaves room for it (CW-1642)', () => {
  expect(weightGoalRule(85, 180, 'Kilograms')).toMatch(/85.*82/)
  for (const [weight, height] of [
    [52, 168],
    [null, 180],
    [85, null]
  ])
    expect(weightGoalRule(weight, height)).toMatch(/^Do not suggest a weight/)
})
