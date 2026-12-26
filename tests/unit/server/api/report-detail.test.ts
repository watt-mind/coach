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
    report: { findFirst: async () => ({ id: 'r', template }) },
    llmUsage: { findFirst: async () => null }
  })
  const { default: handler } = await import('../../../../server/api/reports/[id].get')
  expect((await (handler as any)({})).template).toEqual({ name: 'Weekly' })
})
