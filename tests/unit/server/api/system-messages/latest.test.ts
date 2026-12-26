import { it, expect, vi } from 'vitest'
import handler from '../../../../../server/api/system-messages/latest.get'
const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  systemMessage: { findFirst: vi.fn(), findMany: vi.fn() }
}))
vi.mock('../../../../../server/utils/session', () => ({
  getServerSession: async () => ({ user: { id: 'u' } })
}))
vi.mock('../../../../../server/utils/db', () => ({ prisma: db }))
it('filters by age and audience before selecting the newest message', async () => {
  db.user.findUnique.mockResolvedValue({
    subscriptionTier: 'PRO',
    createdAt: new Date(Date.now() - 86400000)
  })
  db.systemMessage.findMany.mockResolvedValue(Array(5).fill({ type: 'ADVERT' }))
  db.systemMessage.findFirst.mockResolvedValue({ type: 'WARNING' })
  expect(await handler({} as any)).toEqual({ message: { type: 'WARNING' } })
  expect(db.systemMessage.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({
        minUserAgeDays: { lte: 1 },
        type: { notIn: ['ADVERT', 'SHARE'] }
      })
    })
  )
})
