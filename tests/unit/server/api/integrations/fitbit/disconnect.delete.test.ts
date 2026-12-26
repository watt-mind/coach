import { beforeEach, describe, expect, it, vi } from 'vitest'

import handler from '../../../../../../server/api/integrations/fitbit/disconnect.delete'

const { prisma, unsubscribeFitbitWebhooks, ensureValidFitbitToken } = vi.hoisted(() => {
  const prisma = {
    user: { findUnique: vi.fn() },
    integration: {
      findFirst: vi.fn(),
      delete: vi.fn()
    }
  }
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('defineRouteMeta', vi.fn())
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('prisma', prisma)
  return {
    prisma,
    unsubscribeFitbitWebhooks: vi.fn(),
    ensureValidFitbitToken: vi.fn()
  }
})

vi.mock('../../../../../../server/utils/session', () => ({
  getServerSession: vi.fn(async () => ({ user: { id: 'user-1', email: 'athlete@example.com' } }))
}))
vi.mock('../../../../../../server/utils/fitbit', () => ({
  ensureValidFitbitToken
}))
vi.mock('../../../../../../server/utils/fitbit-subscriptions', () => ({
  getFitbitSubscriptionKey: (integration: any) => `key-${integration.id}`,
  unsubscribeFitbitWebhooks
}))

describe('DELETE /api/integrations/fitbit/disconnect', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    prisma.user.findUnique.mockResolvedValue({ id: 'user-1' })
    prisma.integration.delete.mockResolvedValue({})
    ensureValidFitbitToken.mockImplementation(async (integration: any) => integration)
    unsubscribeFitbitWebhooks.mockResolvedValue({ removed: [], notFound: [], failed: [] })
  })

  it('removes Fitbit webhook subscriptions before deleting the integration', async () => {
    const integration = {
      id: 'int-fitbit-1',
      accessToken: 'at-1',
      settings: { webhookSubscriptionsKey: 'key-int-fitbit-1' }
    }
    prisma.integration.findFirst.mockResolvedValue(integration)

    const response = await (handler as any)({})

    expect(response).toMatchObject({ success: true })
    expect(unsubscribeFitbitWebhooks).toHaveBeenCalledWith('at-1', 'key-int-fitbit-1', {
      includeLegacy: false
    })
    expect(prisma.integration.delete).toHaveBeenCalledWith({ where: { id: 'int-fitbit-1' } })
  })

  it('still deletes the integration if Fitbit unsubscribe fails', async () => {
    const integration = { id: 'int-fitbit-2', accessToken: 'at-2', settings: null }
    prisma.integration.findFirst.mockResolvedValue(integration)
    unsubscribeFitbitWebhooks.mockRejectedValue(new Error('fitbit unavailable'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})

    const response = await (handler as any)({})

    expect(response).toMatchObject({ success: true })
    expect(unsubscribeFitbitWebhooks).toHaveBeenCalledWith('at-2', 'key-int-fitbit-2', {
      includeLegacy: true
    })
    expect(prisma.integration.delete).toHaveBeenCalledWith({ where: { id: 'int-fitbit-2' } })
  })
})
