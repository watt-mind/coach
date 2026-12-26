import { beforeEach, expect, it, vi } from 'vitest'
import analyze from '../../../cli/users/analyze'
import trials from '../../../cli/users/trials'
import measurements from '../../../cli/backfill/body-measurements'

const db = vi.hoisted(() => ({ findMany: vi.fn(), update: vi.fn(), recordEntry: vi.fn() }))
vi.mock('@prisma/client', async (original) => ({
  ...(await original<typeof import('@prisma/client')>()),
  PrismaClient: class {
    user = { ...db, count: async () => 1 }
    wellness = { count: async () => 1, findMany: async () => [] }
    bodyMeasurementEntry = { findMany: async () => [] }
    $disconnect = vi.fn()
  }
}))
vi.mock('../../../server/utils/services/bodyMeasurementService', () => ({
  bodyMeasurementService: { recordEntry: db.recordEntry }
}))
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg: vi.fn() }))
vi.mock('pg', () => ({
  default: {
    Pool: class {
      end = vi.fn()
    }
  }
}))
beforeEach(() => {
  vi.stubEnv('DATABASE_URL', 'mock')
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'table').mockImplementation(() => {})
  db.update.mockClear()
})
it('disables analysis only for free accounts with no running entitlement', async () => {
  const future = new Date(Date.now() + 86400000)
  db.findMany.mockResolvedValueOnce(
    [
      {},
      { trialEndsAt: future },
      { partnerCampaignRedemptions: [{ grantedTier: 'SUPPORTER' }] },
      { subscriptionStatus: 'CONTRIBUTOR' },
      { subscriptionTier: 'PRO', subscriptionStatus: 'PAST_DUE', subscriptionPeriodEnd: future }
    ].map((extra, id) => ({
      id: String(id),
      subscriptionStatus: 'NONE',
      subscriptionTier: 'FREE',
      partnerCampaignRedemptions: [],
      ...extra
    }))
  )
  await analyze.parseAsync(['--fix'], { from: 'user' })
  expect(db.update.mock.calls.map(([args]) => args.where.id)).toEqual(['0'])
})
it('does not initialize trial periods without --apply', async () => {
  db.findMany.mockResolvedValue([{ id: 'u', createdAt: new Date() }])
  await trials.parseAsync(['backfill'], { from: 'user' })
  expect(db.update).not.toHaveBeenCalled()
  await trials.parseAsync(['backfill', '--apply'], { from: 'user' })
  expect(db.update).toHaveBeenCalledOnce()
})
it('requires --apply to record profile measurements', async () => {
  db.findMany.mockResolvedValueOnce([{ id: 'u', height: 175 }]).mockResolvedValue([])
  await measurements.parseAsync([], { from: 'user' })
  expect(db.recordEntry).not.toHaveBeenCalled()
  await measurements.parseAsync(['--apply'], { from: 'user' })
  expect(db.recordEntry).toHaveBeenCalledOnce()
})
