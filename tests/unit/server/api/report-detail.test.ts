import { it, expect, vi } from 'vitest'
vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
vi.stubGlobal('defineRouteMeta', () => {})
vi.mock('../../../../server/utils/auth-guard', () => ({
  requireAuth: async () => ({ id: 'owner' })
}))
it('only exposes the name of a template owned by someone else', async () => {
  vi.stubGlobal('getRouterParam', () => 'r')
  const template = { name: 'Weekly', userId: 'other', inputConfig: { sources: [] } }
  vi.stubGlobal('prisma', {
    report: {
      findFirst: async () => ({
        id: 'r',
        template,
        workouts: [
          {
            workout: {
              id: 'ride',
              source: 'garmin',
              tss: 0,
              hrLoad: 48,
              manuallyEditedFields: ['title'],
              tssEstimate: null
            }
          }
        ]
      })
    },
    llmUsage: { findFirst: async () => null }
  })
  const { default: handler } = await import('../../../../server/api/reports/[id].get')
  const result = await (handler as any)({})
  expect(result.workouts).toEqual([
    { workout: { id: 'ride', tss: 0, hrLoad: 48, tssEdited: false } }
  ])
  expect(result.template).toEqual({ name: 'Weekly' })
})
