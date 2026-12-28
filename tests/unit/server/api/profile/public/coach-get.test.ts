import { expect, it, vi } from 'vitest'

vi.stubGlobal('defineEventHandler', (handler: any) => handler)
vi.mock('../../../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'coach' })
}))
vi.mock('../../../../../../server/utils/db', () => ({
  prisma: {
    user: {
      findUnique: async ({ select }: any) => {
        const fields = select.trainingPlans.include.blocks.select.weeks.select.workouts.select
        const workout = { dayIndex: 0, ...(fields.date && { date: new Date('2026-01-11') }) }
        const week = { id: 'week', weekNumber: 1, workouts: [workout] }
        return {
          trainingPlans: [
            {
              user: {},
              isTemplate: false,
              sampleWeeks: [{ weekId: 'week' }],
              blocks: [{ weeks: [week] }]
            }
          ]
        }
      }
    }
  }
}))

it('shows the moved weekday in the coach profile plan picker', async () => {
  const { default: handler } = await import('../../../../../../server/api/profile/public/coach.get')
  const result = await (handler as any)({ context: {} })
  expect(result.availablePlans[0].sampleWeeks[0].workouts[0].dayIndex).toBe(6)
})
