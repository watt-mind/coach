import { beforeEach, describe, expect, it, vi } from 'vitest'

import * as dbModule from '../../../../../server/utils/db'
import { auditLogRepository } from '../../../../../server/utils/repositories/auditLogRepository'
import type { createSubscriptionDb } from '../../../mocks/subscription-db'

const config = vi.hoisted(() => ({
  revenueCatWebhookAuthorization: 'secret',
  revenueCatSecretApiKey: 'rc_key'
}))

vi.stubGlobal('defineEventHandler', (fn: any) => fn)
vi.stubGlobal('getHeader', () => 'secret')
vi.stubGlobal('readBody', async (event: any) => event.body)
vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))

vi.mock('#app/nuxt', () => ({ useRuntimeConfig: () => config }))

vi.mock('../../../../../server/utils/db', async () => {
  const { createSubscriptionDb } = await import('../../../mocks/subscription-db')
  const db = createSubscriptionDb()
  const claims = new Map<string, any>()
  const lifecycle = {
    create: vi.fn(async ({ data }: any) => {
      const id = data.externalEventId
      if (claims.has(id)) {
        throw Object.assign(new Error('Unique constraint'), { code: 'P2002' })
      }
      claims.set(id, { id, userId: null, createdAt: new Date(), ...data })
      return { ...claims.get(id) }
    }),
    findUnique: vi.fn(async ({ where }: any) => claims.get(where.externalEventId) ?? null),
    updateMany: vi.fn(async ({ where, data }: any) => {
      const claim = claims.get(where.externalEventId)
      if (!claim || claim.userId !== where.userId || claim.createdAt >= where.createdAt.lt) {
        return { count: 0 }
      }
      Object.assign(claim, data)
      return { count: 1 }
    }),
    update: vi.fn(async ({ where, data }: any) => Object.assign(claims.get(where.id), data)),
    delete: vi.fn(async ({ where }: any) => claims.delete(where.id))
  }
  const findFirst = vi.fn(
    async ({ where }: any) => db.users.find((user) => where.id.in.includes(user.id)) ?? null
  )
  const user = { ...db.prisma.user, findFirst }
  return { db, claims, prisma: { ...db.prisma, user, subscriptionLifecycleEvent: lifecycle } }
})

vi.mock('../../../../../server/utils/repositories/auditLogRepository', () => ({
  auditLogRepository: { log: vi.fn() }
}))

const { db } = dbModule as unknown as { db: ReturnType<typeof createSubscriptionDb> }
const { claims, prisma } = dbModule as any

const DAY = 86_400_000
const now = Date.now()
const future = new Date(now + 30 * DAY)
const paid = {
  subscriptionTier: 'PRO',
  subscriptionStatus: 'ACTIVE',
  subscriptionPeriodEnd: future
}
const none = { subscriptionTier: 'FREE', subscriptionStatus: 'NONE', subscriptionPeriodEnd: null }
const storeRow = (userId: string) => ({
  userId,
  provider: 'APPLE',
  externalId: `${userId}:APPLE:store_pro`,
  productId: 'store_pro',
  tier: 'PRO',
  status: 'ACTIVE',
  entitlementEnd: future,
  lastEventAt: new Date(now - DAY)
})
const account = (id: string) => db.users.find((user) => user.id === id)
const rowOf = (id: string) => db.rows.find((row) => row.externalId === `${id}:APPLE:store_pro`)

/** RevenueCat says that only these accounts hold the store subscription. */
let holders: string[] = []
let unavailable: string[] = []
const fetched: string[] = []

const deliver = async (event: Record<string, unknown> = {}) => {
  const handler = (await import('../../../../../server/api/webhooks/revenuecat.post')).default
  return handler({
    body: {
      event: {
        id: 'evt_1',
        type: 'TRANSFER',
        event_timestamp_ms: now,
        transferred_from: ['$RCAnonymousID:1', 'user_a'],
        transferred_to: ['user_b', 'unknown'],
        ...event
      }
    }
  } as any)
}

describe('RevenueCat transfers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    claims.clear()
    fetched.length = 0
    holders = ['user_b']
    unavailable = []
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string) => {
        const id = decodeURIComponent(url.split('/').pop()!)
        fetched.push(id)
        if (unavailable.includes(id)) throw new Error('RevenueCat unavailable')
        const held = holders.includes(id)
        return {
          request_date: new Date(now).toISOString(),
          subscriber: {
            entitlements: held ? { pro: { product_identifier: 'store_pro' } } : {},
            subscriptions: held
              ? { store_pro: { store: 'app_store', expires_date: future.toISOString() } }
              : {}
          }
        }
      })
    )
    db.seed({ id: 'user_a', ...paid }, [storeRow('user_a')])
    db.users.push({ id: 'user_b', ...none })
  })

  it('moves access from the source to the destination', async () => {
    await expect(deliver()).resolves.toEqual({ received: true, reconciled: true })

    expect(fetched).toEqual(['user_b', 'user_a'])
    expect(rowOf('user_a')!.status).toBe('EXPIRED')
    expect(account('user_a')).toMatchObject(none)
    expect(account('user_b')).toMatchObject(paid)
    expect(prisma.subscriptionLifecycleEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'user_b' }) })
    )
    expect(vi.mocked(auditLogRepository.log).mock.calls.map(([entry]) => entry)).toEqual(
      ['user_b', 'user_a'].map((userId) =>
        expect.objectContaining({ userId, action: 'REVENUECAT_WEBHOOK_TRANSFER' })
      )
    )
  })

  it('reconciles an account named in both lists once', async () => {
    await deliver({
      transferred_from: ['user_a', 'user_b', 'user_a'],
      transferred_to: ['user_b', 'user_b']
    })

    expect(fetched).toEqual(['user_b', 'user_a'])
  })

  it('links the event to the source when the destination is not local', async () => {
    holders = ['$RCAnonymousID:2']

    await deliver({ transferred_to: ['$RCAnonymousID:2'] })

    expect(fetched).toEqual(['$RCAnonymousID:2', 'user_a'])
    expect(account('user_a')).toMatchObject(none)
    expect(prisma.subscriptionLifecycleEvent.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ userId: 'user_a' }) })
    )
  })

  it.each([
    ['source', 'user_a', paid],
    ['destination', 'user_b', none]
  ])('completes on redelivery when the %s failed', async (_name, failing, destination) => {
    unavailable = [failing]

    await expect(deliver()).rejects.toThrow('RevenueCat unavailable')

    expect(claims.size).toBe(0)
    expect(account('user_a')).toMatchObject(paid)
    expect(account('user_b')).toMatchObject(destination)

    unavailable = []
    await expect(deliver()).resolves.toEqual({ received: true, reconciled: true })

    expect(account('user_a')).toMatchObject(none)
    expect(account('user_b')).toMatchObject(paid)
    const actions = vi.mocked(auditLogRepository.log).mock.calls.map(([entry]) => entry.action)
    expect(actions).toEqual([
      'REVENUECAT_WEBHOOK_UNCONFIRMED',
      'REVENUECAT_WEBHOOK_TRANSFER',
      'REVENUECAT_WEBHOOK_TRANSFER'
    ])
    await expect(deliver()).resolves.toEqual({ received: true, duplicate: true })
  })

  it('keeps every plan while RevenueCat lists no purchase at the destination', async () => {
    holders = []

    await expect(deliver()).rejects.toMatchObject({ statusCode: 503 })

    expect(fetched).toEqual(['user_b', 'unknown'])
    expect(account('user_a')).toMatchObject(paid)
    expect(claims.size).toBe(0)
    expect(auditLogRepository.log).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'REVENUECAT_WEBHOOK_UNCONFIRMED',
        metadata: { eventId: 'evt_1', eventType: 'TRANSFER', statusCode: 503 }
      })
    )
  })

  describe('when an earlier delivery was interrupted', () => {
    const interrupted = (minutesAgo: number) =>
      claims.set('evt_1', {
        id: 'evt_1',
        externalEventId: 'evt_1',
        eventType: 'TRANSFER',
        userId: null,
        createdAt: new Date(Date.now() - minutesAgo * 60_000)
      })

    it('finishes the event on the next one', async () => {
      interrupted(5)

      const results = await Promise.allSettled([deliver(), deliver()])

      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(account('user_b')).toMatchObject(paid)
      await expect(deliver()).resolves.toEqual({ received: true, duplicate: true })
    })

    it('asks for another delivery while the first can still be running', async () => {
      interrupted(0)

      await expect(deliver()).rejects.toMatchObject({ statusCode: 409 })

      expect(claims.size).toBe(1)
      expect(account('user_b')).toMatchObject(none)
    })
  })

  it('keeps access of the source from Stripe', async () => {
    db.rows.push({
      ...storeRow('user_a'),
      provider: 'STRIPE',
      externalId: 'sub_1',
      tier: 'SUPPORTER'
    })

    await deliver()

    expect(account('user_a')).toMatchObject({ ...paid, subscriptionTier: 'SUPPORTER' })
  })

  it('leaves a contributor unchanged', async () => {
    const contributor = { subscriptionTier: 'PRO', subscriptionStatus: 'CONTRIBUTOR' }
    Object.assign(account('user_a')!, contributor)

    await deliver()

    expect(account('user_a')).toMatchObject(contributor)
    expect(rowOf('user_a')!.status).toBe('EXPIRED')
  })

  it('reconciles the one user of a temporary grant', async () => {
    await deliver({
      type: 'TEMPORARY_ENTITLEMENT_GRANT',
      app_user_id: 'user_b',
      transferred_from: undefined,
      transferred_to: undefined
    })

    expect(fetched).toEqual(['user_b'])
    expect(account('user_b')).toMatchObject(paid)
  })

  it('asks for another delivery when a new plan is not listed yet', async () => {
    holders = []
    const event = { transferred_from: ['$RCAnonymousID:1'], transferred_to: ['user_b'] }

    await expect(deliver(event)).rejects.toMatchObject({ statusCode: 503 })
    holders = ['user_b']
    await deliver(event)

    expect(account('user_b')).toMatchObject(paid)
  })

  it('settles without an answer when there is no plan to end', async () => {
    holders = []
    rowOf('user_a')!.status = 'EXPIRED'

    await expect(deliver({ transferred_to: ['unknown'] })).resolves.toMatchObject({
      reconciled: true
    })

    expect(fetched).toEqual([])
  })

  it('keeps a plan that RevenueCat does not list at a temporary grant', async () => {
    await deliver({
      type: 'TEMPORARY_ENTITLEMENT_GRANT',
      app_user_id: 'user_a',
      transferred_from: undefined,
      transferred_to: undefined
    })

    expect(account('user_a')).toMatchObject(paid)
  })
})
