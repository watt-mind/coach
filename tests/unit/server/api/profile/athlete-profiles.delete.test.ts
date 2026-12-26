import { expect, it, vi } from 'vitest'
import { Prisma } from '@prisma/client'
const update = vi.hoisted(() => vi.fn())
vi.mock('../../../../../server/utils/db', () => ({
  prisma: { user: { update }, report: { deleteMany: async () => ({ count: 1 }) } }
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'a' } })
}))
it('resets cached HR and power alignment with the other profile scores', async () => {
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('defineRouteMeta', () => {})
  const handler = (await import('../../../../../server/api/profile/athlete-profiles.delete'))
    .default
  await handler({} as any)
  expect(update).toHaveBeenCalledWith({
    where: { id: 'a' },
    data: expect.objectContaining({
      hrPowerAlignmentScore: null,
      hrPowerAlignmentExplanation: null,
      hrPowerAlignmentExplanationJson: Prisma.DbNull
    })
  })
})
