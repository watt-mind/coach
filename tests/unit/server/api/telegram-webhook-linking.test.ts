import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import webhook from '../../../../server/api/integrations/telegram/webhook.post'

const db = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('getHeader', (event: any, name: string) => event.headers[name])
  return { links: [] as Array<{ userId: string; provider: string; externalUserId: string }> }
})

vi.mock('../../../../server/utils/telegram', () => ({
  sendTelegramMessage: vi.fn(),
  sendTelegramAction: vi.fn()
}))
vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../server/utils/services/chatService', () => ({ chatService: {} }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    // Prisma queries are lazy: they run when awaited, here in order.
    $transaction: async (queries: Array<PromiseLike<unknown>>) => {
      for (const query of queries) await query
    },
    shareToken: {
      findUnique: async () => ({
        userId: 'user-2',
        resourceType: 'TELEGRAM_LINK',
        expiresAt: new Date(Date.now() + 60_000)
      }),
      delete: async () => ({})
    },
    integration: {
      deleteMany: async ({ where }: any) => {
        db.links = db.links.filter(
          (link) =>
            link.provider !== where.provider ||
            link.externalUserId !== where.externalUserId ||
            link.userId === where.userId.not
        )
      },
      // Enforces the unique index on (provider, externalUserId).
      upsert: async ({ create, update, where }: any) => {
        const { userId } = where.userId_provider
        if (
          db.links.some(
            (link) => link.externalUserId === update.externalUserId && link.userId !== userId
          )
        ) {
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' })
        }
        const own = db.links.find((link) => link.userId === userId)
        if (own) Object.assign(own, update)
        else db.links.push(create)
      }
    }
  }
}))

const link = (headers: Record<string, string> = { 'x-telegram-bot-api-secret-token': 'secret' }) =>
  (webhook as any)({ headers, body: { message: { text: '/start token', chat: { id: 1 } } } })

describe('Telegram webhook linking (CW-1112)', () => {
  beforeEach(() => {
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'secret')
    db.links = []
  })
  afterEach(() => vi.unstubAllEnvs())

  it('moves a chat to the account that linked it last', async () => {
    db.links = [
      { userId: 'user-1', provider: 'telegram', externalUserId: '1' },
      { userId: 'user-3', provider: 'telegram', externalUserId: '3' }
    ]
    await expect(link()).resolves.toEqual({ status: 'linked' })
    expect(db.links.map(({ userId, externalUserId }) => [userId, externalUserId])).toEqual([
      ['user-3', '3'],
      ['user-2', '1']
    ])
  })

  it('links the same account again', async () => {
    db.links = [{ userId: 'user-2', provider: 'telegram', externalUserId: 'old' }]
    await expect(link()).resolves.toEqual({ status: 'linked' })
    expect(db.links).toEqual([{ userId: 'user-2', provider: 'telegram', externalUserId: '1' }])
  })

  it.each([undefined, ''])('rejects every request when the secret is %j', async (secret) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', secret)
    for (const headers of [{}, { 'x-telegram-bot-api-secret-token': '' }] as any[]) {
      await expect(link(headers)).rejects.toMatchObject({ statusCode: 403 })
    }
    expect(db.links).toEqual([])
  })

  it('rejects a wrong or missing header', async () => {
    await expect(link({})).rejects.toMatchObject({ statusCode: 403 })
    await expect(link({ 'x-telegram-bot-api-secret-token': 'other' })).rejects.toMatchObject({
      statusCode: 403
    })
  })
})
