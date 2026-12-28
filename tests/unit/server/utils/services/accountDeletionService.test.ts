import { Prisma } from '@prisma/client'
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  runDeleteUserAccount,
  scheduleAccountDeletion
} from '../../../../../server/utils/services/accountDeletionService'
import { dispatchTask } from '../../../../../server/utils/task-dispatcher'

const mocks = vi.hoisted(() => ({
  findUser: vi.fn(),
  deleteUser: vi.fn(),
  deleteGroups: vi.fn(),
  deleteChatRooms: vi.fn(),
  redactChatMessages: vi.fn(),
  redactSupportMessages: vi.fn(),
  redactUsage: vi.fn(),
  redactAuditLogs: vi.fn(),
  updateDeliveries: vi.fn(),
  transaction: vi.fn(),
  revoke: vi.fn(),
  lockUser: vi.fn(),
  list: vi.fn(),
  retrieve: vi.fn(),
  cancel: vi.fn(),
  sessions: vi.fn(),
  expire: vi.fn(),
  readSession: vi.fn(),
  accounts: vi.fn(),
  updateCustomer: vi.fn(),
  client: vi.fn(),
  garmin: vi.fn(),
  email: vi.fn(),
  chatFiles: vi.fn()
}))

vi.mock('stripe', () => ({
  default: class {
    customers = { update: mocks.updateCustomer }
    subscriptions = { list: mocks.list, retrieve: mocks.retrieve, cancel: mocks.cancel }
    checkout = {
      sessions: { list: mocks.sessions, expire: mocks.expire, retrieve: mocks.readSession }
    }
    constructor(key: string) {
      mocks.client(key)
    }
  }
}))
vi.mock('../../../../../server/utils/db', () => ({
  prisma: {
    user: { findUnique: mocks.findUser, delete: mocks.deleteUser },
    account: { findMany: mocks.accounts },
    session: { deleteMany: (query: unknown) => mocks.revoke('session', query) },
    oAuthToken: { deleteMany: (query: unknown) => mocks.revoke('oAuthToken', query) },
    oAuthAuthCode: { deleteMany: (query: unknown) => mocks.revoke('oAuthAuthCode', query) },
    apiKey: { deleteMany: (query: unknown) => mocks.revoke('apiKey', query) },
    integration: { findFirst: vi.fn(async () => ({ id: 'garmin-1' })) },
    llmUsage: { updateMany: mocks.redactUsage },
    auditLog: { updateMany: mocks.redactAuditLogs },
    emailDelivery: { updateMany: mocks.updateDeliveries },
    supportMessage: { updateMany: mocks.redactSupportMessages },
    chatRoom: { deleteMany: mocks.deleteChatRooms },
    chatMessage: { updateMany: mocks.redactChatMessages },
    athleteGroup: { deleteMany: mocks.deleteGroups },
    $queryRaw: mocks.lockUser,
    $transaction: mocks.transaction
  }
}))
vi.mock('../../../../../server/utils/chat-files', () => ({ deleteAllChatFiles: mocks.chatFiles }))
vi.mock('../../../../../server/utils/garmin', () => ({ deRegisterGarminUser: mocks.garmin }))
vi.mock('../../../../../server/utils/audit', () => ({ logAction: vi.fn() }))
vi.mock('../../../../../server/utils/task-dispatcher', () => ({ dispatchTask: vi.fn() }))
vi.mock('../../../../../server/utils/task-registry', () => ({ registerTaskHandler: vi.fn() }))
vi.mock('../../../../../server/utils/services/emailDeliveryService', () => ({
  EmailDeliveryService: { runSendEmail: mocks.email }
}))

const missing = () => Object.assign(new Error('No such subscription'), { code: 'resource_missing' })

const subscription = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  status: 'active',
  items: { data: [{ price: { id: 'price_retired', product: 'prod_pro' } }] },
  ...overrides
})
const plan = (...prices: [id: string, product: string, name?: string][]) => ({
  items: {
    data: prices.map(([id, product, nickname]) => ({ price: { id, product, nickname } }))
  }
})

/** What Stripe holds. Listing covers `listed`; every subscription can be read by id. */
const stripeHas = (listed: any[], unlisted: any[] = []) => {
  const all = [...listed, ...unlisted]
  mocks.list.mockImplementation(async function* () {
    yield* listed
  })
  mocks.retrieve.mockImplementation(async (id: string) => {
    const found = all.find((item) => item.id === id)
    if (!found) throw missing()
    return found
  })
  mocks.cancel.mockImplementation(async (id: string) => {
    const found = all.find((item) => item.id === id)
    if (!found || found.status === 'canceled') throw missing()
    return Object.assign(found, { status: 'canceled' })
  })
}
const userHas = (overrides = {}) =>
  mocks.findUser.mockResolvedValue({
    id: 'user-1',
    email: 'athlete@example.com',
    name: 'Athlete',
    stripeCustomerId: 'cus_1',
    stripeSubscriptionId: 'sub_1',
    providerSubscriptions: [],
    ...overrides
  })

const run = () =>
  runDeleteUserAccount({
    userId: 'user-1',
    notificationEmail: { requestedAt: '2026-01-01T00:00:00.000Z', initiatedBy: 'self' }
  })
const canceled = () => mocks.cancel.mock.calls.map(([id]) => id)

describe('runDeleteUserAccount and Stripe', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const name of Object.keys(process.env)) {
      if (/^(NUXT_)?STRIPE_/.test(name)) vi.stubEnv(name, '')
    }
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test')
    vi.stubEnv('STRIPE_PRO_PRODUCT_ID', 'prod_pro')
    vi.stubEnv('STRIPE_SUPPORTER_MONTHLY_PRICE_ID', 'price_supporter')
    mocks.deleteUser.mockResolvedValue({ id: 'user-1' })
    mocks.transaction.mockImplementation((steps) => Promise.all(steps))
    mocks.sessions.mockResolvedValue({ data: [] })
    userHas()
    stripeHas([subscription('sub_1')])
  })

  afterEach(() => vi.unstubAllEnvs())

  it.each(['active', 'trialing', 'past_due', 'unpaid', 'incomplete', 'paused'])(
    'cancels a subscription that is %s before the user is deleted',
    async (status) => {
      stripeHas([subscription('sub_1', { status })])

      await expect(run()).resolves.toEqual({ success: true, userId: 'user-1' })

      expect(mocks.cancel).toHaveBeenCalledWith('sub_1', { invoice_now: false, prorate: false })
      expect(mocks.updateCustomer).toHaveBeenCalledWith('cus_1', {
        metadata: { coachWattsDeletedUserId: 'user-1' }
      })
      expect(mocks.cancel.mock.invocationCallOrder[0]!).toBeLessThan(
        mocks.deleteUser.mock.invocationCallOrder[0]!
      )
      expect(mocks.garmin).toHaveBeenCalledTimes(1)
      expect(mocks.email).toHaveBeenCalledTimes(1)
    }
  )

  it('cancels every Coach Watts subscription, stored or only listed', async () => {
    userHas({
      providerSubscriptions: [
        { externalId: 'sub_1' },
        { externalId: 'sub_other_customer' },
        { externalId: 'user-1:STRIPE:prod_pro' }
      ]
    })
    const listed = Array.from({ length: 120 }, (_, i) => subscription(`sub_${i + 1}`))
    stripeHas(listed, [
      subscription('sub_other_customer', plan(['price_supporter', 'prod_supporter']))
    ])

    await run()

    expect(canceled()).toHaveLength(121)
    expect(canceled()).toEqual(expect.arrayContaining(['sub_120', 'sub_other_customer']))
    expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_1', status: 'all' })
    )
  })

  it('leaves subscriptions alone that are not clearly for Coach Watts', async () => {
    userHas({ stripeSubscriptionId: 'sub_named_pro' })
    stripeHas([
      subscription('sub_other_app', plan(['price_x', 'prod_x'])),
      subscription('sub_named_pro', plan(['price_y', 'prod_y', 'Other App Pro'])),
      subscription('sub_mixed', plan(['price_supporter', 'prod_supporter'], ['price_x', 'prod_x'])),
      subscription('sub_empty', plan())
    ])

    await run()

    expect(mocks.cancel).not.toHaveBeenCalled()
    expect(mocks.deleteUser).toHaveBeenCalledTimes(1)
    // The stored one is reported, so that support can look at it.
    expect(console.error).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ subscriptionId: 'sub_named_pro' })
    )
  })

  it('cancels a stored subscription to a retired plan that this user bought here', async () => {
    stripeHas([subscription('sub_1', plan(['price_old', 'prod_old']))])
    mocks.sessions.mockResolvedValue({ data: [{ metadata: { userId: 'user-2' } }] })
    await run()
    expect(mocks.cancel).not.toHaveBeenCalled()

    mocks.sessions.mockResolvedValue({ data: [{ metadata: { userId: 'user-1' } }] })
    await run()
    expect(mocks.sessions).toHaveBeenLastCalledWith({ subscription: 'sub_1', limit: 1 })
    expect(canceled()).toEqual(['sub_1'])
  })

  it.each(['list', 'retrieve', 'cancel'] as const)(
    'keeps the user when Stripe fails to %s',
    async (method) => {
      userHas({ stripeSubscriptionId: 'sub_2' })
      stripeHas([subscription('sub_1')], [subscription('sub_2')])
      mocks[method].mockImplementation(() => {
        throw Object.assign(new Error('Stripe unavailable'), { type: 'StripeAPIError' })
      })

      await expect(run()).rejects.toThrow('Stripe unavailable')

      expect(mocks.deleteUser).not.toHaveBeenCalled()
      expect(mocks.email).not.toHaveBeenCalled()
    }
  )

  it('completes on a retry after a partial cancellation', async () => {
    stripeHas([subscription('sub_1'), subscription('sub_2')])
    const cancel = mocks.cancel.getMockImplementation()!
    mocks.cancel.mockImplementationOnce(cancel).mockRejectedValueOnce(new Error('Timeout'))

    await expect(run()).rejects.toThrow('Timeout')
    expect(mocks.deleteUser).not.toHaveBeenCalled()

    await run()

    expect(canceled()).toEqual(['sub_1', 'sub_2', 'sub_2'])
    expect(mocks.deleteUser).toHaveBeenCalledTimes(1)
  })

  it("deletes the groups of the user's teams before the teams go with the account", async () => {
    await runDeleteUserAccount({ userId: 'user-1' })

    // Only team groups of owned teams match; private groups have no team.
    expect(mocks.deleteGroups).toHaveBeenCalledWith({ where: { team: { ownerId: 'user-1' } } })
    expect(mocks.deleteGroups.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.deleteUser.mock.invocationCallOrder[0]!
    )
  })

  it('keeps the account until its chat files are gone (CW-1250)', async () => {
    mocks.chatFiles.mockRejectedValueOnce(new Error('storage is down'))
    await expect(runDeleteUserAccount({ userId: 'user-1' })).rejects.toThrow('storage is down')
    expect(mocks.deleteUser).not.toHaveBeenCalled()

    await runDeleteUserAccount({ userId: 'user-1' })
    expect(mocks.chatFiles).toHaveBeenLastCalledWith('user-1')
    expect(mocks.deleteUser).toHaveBeenCalledTimes(1)
  })

  it('deletes when the subscriptions are already over or gone', async () => {
    userHas({ providerSubscriptions: [{ externalId: 'sub_gone' }] })
    stripeHas([
      subscription('sub_1', { status: 'canceled' }),
      subscription('sub_2', { status: 'incomplete_expired' })
    ])
    await run()
    expect(mocks.cancel).not.toHaveBeenCalled()

    // Canceled by someone else after it was listed.
    stripeHas([subscription('sub_1')])
    mocks.cancel.mockRejectedValue(missing())
    await run()

    // The whole customer no longer exists.
    mocks.list.mockImplementation(() => {
      throw missing()
    })
    mocks.sessions.mockRejectedValue(missing())
    mocks.retrieve.mockRejectedValue(missing())
    await run()

    expect(mocks.deleteUser).toHaveBeenCalledTimes(3)
  })

  it('does not contact Stripe for a user without Stripe data', async () => {
    userHas({ stripeCustomerId: null, stripeSubscriptionId: null })

    await run()

    expect(mocks.client).not.toHaveBeenCalled()
    expect(mocks.deleteUser).toHaveBeenCalledTimes(1)
  })

  it('keeps the user when there is no Stripe key to end a subscription with', async () => {
    vi.stubEnv('STRIPE_SECRET_KEY', '')

    await expect(run()).rejects.toThrow('Stripe is not configured')
    expect(mocks.deleteUser).not.toHaveBeenCalled()

    userHas({ stripeCustomerId: null, stripeSubscriptionId: null })
    await run()
    expect(mocks.client).not.toHaveBeenCalled()
    expect(mocks.deleteUser).toHaveBeenCalledTimes(1)
  })

  describe('open checkouts', () => {
    const open = (id: string, userId: string) => ({ id, metadata: { userId } })

    it('expires the ones of this user before it lists the subscriptions', async () => {
      mocks.sessions.mockResolvedValue({ data: [open('cs_1', 'user-1'), open('cs_2', 'other')] })

      await run()

      expect(mocks.sessions).toHaveBeenCalledWith({
        customer: 'cus_1',
        status: 'open',
        limit: 100
      })
      expect(mocks.expire.mock.calls).toEqual([['cs_1']])
      expect(mocks.expire.mock.invocationCallOrder[0]!).toBeLessThan(
        mocks.list.mock.invocationCallOrder[0]!
      )
    })

    it('goes on when a checkout was paid meanwhile, and stops when it is still open', async () => {
      mocks.sessions.mockResolvedValue({ data: [open('cs_1', 'user-1')] })
      mocks.expire.mockRejectedValue(new Error('not open'))

      mocks.readSession.mockResolvedValue({ status: 'open' })
      await expect(run()).rejects.toThrow('not open')
      expect(mocks.deleteUser).not.toHaveBeenCalled()

      mocks.readSession.mockResolvedValue({ status: 'complete' })
      await run()
      expect(canceled()).toEqual(['sub_1'])
      expect(mocks.deleteUser).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps the user when no plan is configured to compare a live subscription with', async () => {
    vi.stubEnv('STRIPE_PRO_PRODUCT_ID', '')
    vi.stubEnv('STRIPE_SUPPORTER_MONTHLY_PRICE_ID', '')

    await expect(run()).rejects.toThrow('No Stripe product or price ids are configured')

    expect(mocks.cancel).not.toHaveBeenCalled()
    expect(mocks.deleteUser).not.toHaveBeenCalled()
  })
})

describe('runDeleteUserAccount and AI usage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    userHas({ stripeCustomerId: null, stripeSubscriptionId: null })
  })

  it('clears the content in one transaction with the deletion', async () => {
    const steps = [
      'lock user',
      'redact',
      'clear keys',
      'redact emails',
      'redact support messages',
      'redact audit logs',
      'delete chat rooms',
      'lock teams',
      'delete groups',
      'delete'
    ]
    mocks.lockUser.mockReturnValueOnce(steps[0]).mockReturnValueOnce(steps[7])
    mocks.redactUsage.mockReturnValue(steps[1])
    mocks.updateDeliveries.mockReturnValueOnce(steps[2]).mockReturnValueOnce(steps[3])
    mocks.redactSupportMessages.mockReturnValue(steps[4])
    mocks.redactAuditLogs.mockReturnValue(steps[5])
    mocks.deleteChatRooms.mockReturnValue(steps[6])
    mocks.deleteGroups.mockReturnValue(steps[8])
    mocks.deleteUser.mockReturnValue(steps[9])

    await run()

    expect(mocks.transaction).toHaveBeenCalledExactlyOnceWith(steps)
    expect(mocks.redactUsage).toHaveBeenCalledExactlyOnceWith({
      where: { userId: 'user-1' },
      data: {
        promptFull: null,
        responseFull: null,
        promptPreview: null,
        responsePreview: null,
        errorMessage: null,
        feedbackText: null,
        entityId: null,
        turnId: null
      }
    })
  })

  it('clears the details of the activity log, except what admins did', async () => {
    await run()

    expect(mocks.redactAuditLogs).toHaveBeenCalledExactlyOnceWith({
      where: {
        userId: 'user-1',
        NOT: { action: { startsWith: 'admin', mode: 'insensitive' } }
      },
      data: { ipAddress: null, userAgent: null, metadata: Prisma.DbNull }
    })
  })

  it('matches invitations whatever the case of the address, and only that address', async () => {
    const user = await mocks.findUser()
    mocks.findUser.mockResolvedValue({ ...user, email: 'an_ath%lete@example.com' })
    await run()

    const [, [content]] = mocks.updateDeliveries.mock.calls as any
    expect(content.where.OR[1].toEmail).toEqual({
      equals: 'an\\_ath\\%lete@example.com',
      mode: 'insensitive'
    })
  })

  it('clears email deliveries but keeps what delivery reports and duplicate checks use', async () => {
    await run()

    const [[keys], [content]] = mocks.updateDeliveries.mock.calls as any
    const toEmail = { equals: 'athlete@example.com', mode: 'insensitive' }
    const owned = { OR: [{ userId: 'user-1' }, { userId: null, toEmail }] }
    expect(keys.where.AND[0]).toEqual(owned)
    expect(keys.data).toEqual({ idempotencyKey: null })
    expect(content.where).toEqual(owned)
    expect(content.data).toMatchObject({ toEmail: '', subject: '', htmlBody: null, textBody: null })
    expect(content.data).toHaveProperty('metadata')
    for (const kept of ['providerMessageId', 'idempotencyKey', 'status', 'errorCode']) {
      expect(content.data).not.toHaveProperty(kept)
    }
  })

  it('fails the deletion when the transaction is rolled back', async () => {
    mocks.transaction.mockRejectedValue(new Error('rolled back'))
    await expect(run()).rejects.toThrow('rolled back')
  })

  it('redacts support messages matched by user id or account email', async () => {
    const user = await mocks.findUser()
    mocks.findUser.mockResolvedValue({ ...user, email: 'an_ath%lete@example.com' })

    await run()

    expect(mocks.redactSupportMessages).toHaveBeenCalledExactlyOnceWith({
      where: {
        OR: [
          { userId: 'user-1' },
          { userId: null, email: { equals: 'an\\_ath\\%lete@example.com', mode: 'insensitive' } }
        ]
      },
      data: {
        userId: null,
        email: null,
        name: null,
        subject: '',
        message: ''
      }
    })
  })
})

describe('scheduleAccountDeletion and Stripe', () => {
  const schedule = () =>
    scheduleAccountDeletion({ userId: 'user-1', actor: { type: 'self', id: 'user-1' } })

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('NUXT_STRIPE_SECRET_KEY', 'sk_test')
    vi.stubEnv('NUXT_STRIPE_PRO_PRODUCT_ID', 'prod_pro')
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'job-1' })
    mocks.accounts.mockResolvedValue([])
    mocks.sessions.mockResolvedValue({ data: [] })
    mocks.transaction.mockImplementation((steps) => Promise.all(steps))
    userHas()
    stripeHas([subscription('sub_1')])
  })

  afterEach(() => vi.unstubAllEnvs())

  it('cancels the subscription before the job starts', async () => {
    await schedule()

    expect(canceled()).toEqual(['sub_1'])
    expect(mocks.cancel.mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(dispatchTask).mock.invocationCallOrder[0]!
    )
  })

  it('ends all access as soon as the job is scheduled', async () => {
    await schedule()

    const where = { where: { userId: 'user-1' } }
    expect(mocks.revoke.mock.calls).toEqual([
      ['session', where],
      ['oAuthToken', where],
      ['oAuthAuthCode', where],
      ['apiKey', where]
    ])
    expect(mocks.revoke.mock.invocationCallOrder[0]!).toBeGreaterThan(
      vi.mocked(dispatchTask).mock.invocationCallOrder[0]!
    )
  })

  it('starts no deletion when Stripe fails', async () => {
    mocks.cancel.mockRejectedValue(new Error('Stripe is down'))

    await expect(schedule()).rejects.toMatchObject({ statusCode: 503 })

    expect(mocks.revoke).not.toHaveBeenCalled()
    expect(dispatchTask).not.toHaveBeenCalled()
  })

  it('lets a worker without a Stripe key finish what the request settled', async () => {
    await schedule()
    vi.stubEnv('NUXT_STRIPE_SECRET_KEY', '')
    vi.stubEnv('STRIPE_SECRET_KEY', '')

    await runDeleteUserAccount(vi.mocked(dispatchTask).mock.calls[0]![1] as any)

    expect(mocks.deleteUser).toHaveBeenCalledTimes(1)
  })

  it('deletes solo chat rooms and redacts the deleted user messages in shared rooms', async () => {
    await expect(run()).resolves.toEqual({ success: true, userId: 'user-1' })

    expect(mocks.deleteChatRooms).toHaveBeenCalledWith({
      where: {
        users: {
          some: { userId: 'user-1' },
          every: { userId: 'user-1' }
        }
      }
    })
    expect(mocks.redactChatMessages).toHaveBeenCalledWith({
      where: { senderId: 'user-1' },
      data: expect.objectContaining({
        content: '',
        senderId: ''
      })
    })
    expect(mocks.deleteChatRooms.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.deleteUser.mock.invocationCallOrder[0]!
    )
    // Before the transaction, whose time limit is too short for a search through all messages.
    expect(mocks.redactChatMessages.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.lockUser.mock.invocationCallOrder[0]!
    )
    expect(mocks.redactChatMessages.mock.invocationCallOrder[0]!).toBeLessThan(
      mocks.deleteUser.mock.invocationCallOrder[0]!
    )
  })
})

describe('scheduleAccountDeletion and Sign in with Apple', () => {
  const appleFetch = vi.fn()
  const schedule = () =>
    scheduleAccountDeletion({ userId: 'user-1', actor: { type: 'self', id: 'user-1' } })

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal('fetch', appleFetch)
    vi.stubEnv('APPLE_ID', 'com.example.web')
    vi.stubEnv('APPLE_CLIENT_SECRET', 'client-secret')
    vi.mocked(dispatchTask).mockResolvedValue({ id: 'job-1' })
    userHas({ stripeCustomerId: null, stripeSubscriptionId: null })
    mocks.accounts.mockResolvedValue([{ refresh_token: 'refresh-1', access_token: 'access-1' }])
    appleFetch.mockResolvedValue({ ok: true, status: 200 })
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it('revokes the stored token once', async () => {
    await expect(schedule()).resolves.toMatchObject({ success: true })

    expect(mocks.accounts.mock.calls[0]![0].where).toEqual({ userId: 'user-1', provider: 'apple' })
    expect(appleFetch).toHaveBeenCalledTimes(1)
    const [url, request] = appleFetch.mock.calls[0]!
    expect(url).toBe('https://appleid.apple.com/auth/revoke')
    expect(Object.fromEntries(request.body)).toEqual({
      client_id: 'com.example.web',
      client_secret: 'client-secret',
      token: 'refresh-1',
      token_type_hint: 'refresh_token'
    })
  })

  it('deletes the account when Apple fails, and logs no token', async () => {
    appleFetch.mockResolvedValue({ ok: false, status: 400 })

    await expect(schedule()).resolves.toMatchObject({ success: true, jobId: 'job-1' })
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
    expect(logged).toContain('Apple answered 400')
    expect(logged).not.toMatch(/refresh-1|client-secret/)
  })

  it('asks Apple nothing for an account without an Apple login', async () => {
    mocks.accounts.mockResolvedValue([])
    await schedule()
    expect(appleFetch).not.toHaveBeenCalled()
  })

  it('revokes nothing when the deletion could not be scheduled', async () => {
    vi.mocked(dispatchTask).mockRejectedValue(new Error('queue down'))
    await expect(schedule()).rejects.toThrow('queue down')
    expect(appleFetch).not.toHaveBeenCalled()
  })
})

it('tells the athlete to cancel store subscriptions in the store', () => {
  const source = readFileSync('app/components/settings/DangerZone.vue', 'utf8')
  const modal = source.slice(source.indexOf('isDeleteAccountModalOpen"'))
  expect(modal).toContain("t('danger_modal_delete_account_billing')")
  const texts = JSON.parse(readFileSync('app/i18n/en/settings.json', 'utf8'))
  expect(texts.danger_modal_delete_account_billing).toMatch(
    /App Store or Google Play subscriptions: cancel those in the store/
  )
})
