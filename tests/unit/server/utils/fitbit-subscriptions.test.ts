import type { Integration } from '@prisma/client'
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'

import {
  ensureFitbitWebhookSubscriptions,
  FITBIT_WEBHOOK_COLLECTIONS,
  getFitbitSubscriptionId,
  getFitbitSubscriptionKey,
  subscribeFitbitWebhooks,
  unsubscribeFitbitWebhooks
} from '../../../../server/utils/fitbit-subscriptions'

const { executeRaw, ensureValidFitbitToken } = vi.hoisted(() => ({
  executeRaw: vi.fn(),
  ensureValidFitbitToken: vi.fn(async (integration: Integration) => integration)
}))

vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    $executeRaw: executeRaw
  }
}))
vi.mock('../../../../server/utils/fitbit', () => ({
  ensureValidFitbitToken
}))

describe('subscribeFitbitWebhooks', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
    executeRaw.mockReset().mockResolvedValue({})
    ensureValidFitbitToken.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('subscribes to all Fitbit webhook collections with a unique ID per integration and collection', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('', { status: 201 }))

    const result = await subscribeFitbitWebhooks('access-token', 'int-user-1')

    expect(result.subscribed).toEqual([...FITBIT_WEBHOOK_COLLECTIONS])
    expect(result.alreadySubscribed).toEqual([])
    expect(result.failed).toEqual([])
    expect(fetch).toHaveBeenCalledTimes(FITBIT_WEBHOOK_COLLECTIONS.length)

    for (const collection of FITBIT_WEBHOOK_COLLECTIONS) {
      expect(fetch).toHaveBeenCalledWith(
        `https://api.fitbit.com/1/user/-/${collection}/apiSubscriptions/${getFitbitSubscriptionId('int-user-1', collection)}.json`,
        expect.objectContaining({
          method: 'POST',
          headers: { Authorization: 'Bearer access-token' }
        })
      )
    }
  })

  it('treats 409 as already subscribed only when this user owns the matching subscription ID', async () => {
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (init?.method === 'POST') return new Response('conflict', { status: 409 })
      const collection = FITBIT_WEBHOOK_COLLECTIONS.find((c) => url.includes(`/${c}/`))!
      return new Response(
        JSON.stringify({
          apiSubscriptions: [
            {
              collectionType: collection,
              subscriptionId: getFitbitSubscriptionId('int-user-1', collection)
            }
          ]
        }),
        { status: 200 }
      )
    })

    const result = await subscribeFitbitWebhooks('access-token', 'int-user-1')

    expect(result.subscribed).toEqual([])
    expect(result.alreadySubscribed).toEqual([...FITBIT_WEBHOOK_COLLECTIONS])
    expect(result.failed).toEqual([])
  })

  it('records 409 as a failure when this user does not hold a subscription for that collection', async () => {
    vi.mocked(fetch).mockImplementation(async (_input, init) => {
      if (init?.method === 'POST') return new Response('conflict', { status: 409 })
      return new Response(JSON.stringify({ apiSubscriptions: [] }), { status: 200 })
    })

    const result = await subscribeFitbitWebhooks('access-token', 'int-user-2')

    expect(result.subscribed).toEqual([])
    expect(result.alreadySubscribed).toEqual([])
    expect(result.failed).toHaveLength(FITBIT_WEBHOOK_COLLECTIONS.length)
    expect(result.failed[0]?.status).toBe(409)
  })

  it('migrates a legacy coachwatts subscription to the unique per-integration ID on 409', async () => {
    let deletedLegacy = false
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (
        url.includes('/foods/apiSubscriptions/int-legacy-foods.json') &&
        init?.method === 'POST'
      ) {
        return deletedLegacy
          ? new Response('', { status: 201 })
          : new Response('conflict', { status: 409 })
      }
      if (url.endsWith('/foods/apiSubscriptions.json') && init?.method === 'GET') {
        return new Response(
          JSON.stringify({
            apiSubscriptions: [{ collectionType: 'foods', subscriptionId: 'coachwatts' }]
          }),
          { status: 200 }
        )
      }
      if (url.endsWith('/foods/apiSubscriptions/coachwatts.json') && init?.method === 'DELETE') {
        deletedLegacy = true
        return new Response(null, { status: 204 })
      }
      return new Response('', { status: 201 })
    })

    const result = await subscribeFitbitWebhooks('access-token', 'int-legacy')

    expect(deletedLegacy).toBe(true)
    expect(result.subscribed).toEqual([...FITBIT_WEBHOOK_COLLECTIONS])
    expect(result.failed).toEqual([])
  })

  it('replaces a subscription left from an earlier connection', async () => {
    const deleted: string[] = []
    vi.mocked(fetch).mockImplementation(async (input, init) => {
      const url = String(input)
      if (init?.method === 'DELETE') {
        deleted.push(url)
        return new Response(null, { status: 204 })
      }
      if (init?.method === 'GET') {
        return new Response(
          JSON.stringify({ apiSubscriptions: [{ subscriptionId: 'old-connection' }] })
        )
      }
      return new Response('', { status: deleted.length < 4 ? 409 : 201 })
    })

    const result = await subscribeFitbitWebhooks('access-token', 'int-new')

    expect(deleted).toHaveLength(FITBIT_WEBHOOK_COLLECTIONS.length)
    expect(deleted[0]).toContain('/apiSubscriptions/old-connection.json')
    expect(result.failed).toEqual([])
  })

  it('uses another short id after connecting a different Fitbit account', () => {
    const id = '3f0c1f0e-1111-2222-3333-444455556666'
    const key = getFitbitSubscriptionKey({ id, externalUserId: 'A' })
    expect(key).not.toBe(getFitbitSubscriptionKey({ id, externalUserId: 'B' }))
    expect(getFitbitSubscriptionId(key, 'activities').length).toBeLessThanOrEqual(50)
  })

  it('records failures for other HTTP errors', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response('bad request', { status: 400 }))

    const result = await subscribeFitbitWebhooks('access-token', 'int-user-1')

    expect(result.failed).toHaveLength(FITBIT_WEBHOOK_COLLECTIONS.length)
    expect(result.failed[0]?.status).toBe(400)
  })
})

describe('unsubscribeFitbitWebhooks', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('deletes each per-integration collection subscription and tolerates 404', async () => {
    vi.mocked(fetch).mockImplementation(async (input) => {
      if (String(input).includes('/sleep/')) return new Response('', { status: 404 })
      return new Response(null, { status: 204 })
    })

    const result = await unsubscribeFitbitWebhooks('access-token', 'int-user-1')

    expect(result.removed).toEqual(['foods', 'body', 'activities'])
    expect(result.notFound).toEqual(['sleep'])
    expect(result.failed).toEqual([])
    expect(fetch).toHaveBeenCalledWith(
      'https://api.fitbit.com/1/user/-/foods/apiSubscriptions/int-user-1-foods.json',
      expect.objectContaining({
        method: 'DELETE',
        headers: { Authorization: 'Bearer access-token' }
      })
    )
  })
})

describe('ensureFitbitWebhookSubscriptions', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 201 })))
    executeRaw.mockReset().mockResolvedValue({})
    ensureValidFitbitToken.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('registers subscriptions once for existing users and persists webhookSubscriptionsKey', async () => {
    const existing = {
      id: 'int-existing',
      accessToken: 'at',
      settings: { ingestWellness: true }
    } as unknown as Integration

    const result = await ensureFitbitWebhookSubscriptions(existing)

    expect(result?.subscribed).toEqual([...FITBIT_WEBHOOK_COLLECTIONS])
    expect(ensureValidFitbitToken).toHaveBeenCalledWith(existing)
    // The settings themselves are not written back, only the key.
    expect(executeRaw.mock.calls[0]!.slice(1)).toEqual([
      getFitbitSubscriptionKey(existing),
      'int-existing'
    ])
  })

  it('skips work on subsequent syncs once webhookSubscriptionsKey matches unless forced', async () => {
    const migrated = {
      id: 'int-migrated',
      accessToken: 'at',
      externalUserId: 'fitbit-1',
      settings: {
        webhookSubscriptionsKey: getFitbitSubscriptionKey({
          id: 'int-migrated',
          externalUserId: 'fitbit-1'
        })
      }
    } as unknown as Integration

    expect(await ensureFitbitWebhookSubscriptions(migrated)).toBeNull()
    expect(fetch).not.toHaveBeenCalled()

    const forced = await ensureFitbitWebhookSubscriptions(migrated, { force: true })
    expect(forced?.subscribed).toEqual([...FITBIT_WEBHOOK_COLLECTIONS])
  })
})
