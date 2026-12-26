import { expect, it, vi } from 'vitest'
import { prisma } from '../../../../../server/utils/db'
import { findWeeklyPlan } from '../../../../../server/utils/plans/current-weekly-plan'

vi.mock('../../../../../server/utils/db', () => ({
  prisma: { weeklyTrainingPlan: { findFirst: vi.fn(async () => null) } }
}))

it('looks at no week of an ended plan and at no draft preview', async () => {
  await findWeeklyPlan('user-1', new Date('2026-03-16'))
  const queries = vi.mocked(prisma.weeklyTrainingPlan.findFirst).mock.calls
  expect(queries).toHaveLength(2)
  for (const [query] of queries) {
    expect(query!.where!.status).toEqual({ notIn: ['PREVIEW', 'ARCHIVED'] })
  }
})
