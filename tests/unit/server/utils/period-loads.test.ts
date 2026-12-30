import { expect, it, vi } from 'vitest'
import { periodOpeningLoads } from '../../../../server/utils/period-loads'

vi.mock('../../../../server/utils/db', () => ({ prisma: {} }))

const empty = { ctl: 0, atl: 0 }

it.each([
  [
    'the loads before the period',
    { ctl: 40, atl: 30 },
    [{ ctl: 45, atl: 40 }],
    { ctl: 40, atl: 30 }
  ],
  ['the first import after empty days', empty, [empty, { ctl: 60, atl: 55 }], { ctl: 60, atl: 55 }],
  ['zero when the first load is the first training', empty, [empty, { ctl: 1, atl: 6 }], empty],
  ['zero without any load', empty, [empty], empty]
])('measures the change from %s', (_name, before, days, expected) => {
  expect(periodOpeningLoads(before, days)).toEqual(expected)
})
