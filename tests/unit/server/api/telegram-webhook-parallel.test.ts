import { beforeEach, describe, expect, it, vi } from 'vitest'
import webhook from '../../../../server/api/integrations/telegram/webhook.post'

const { rows, held, generateText } = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('getHeader', (event: any, name: string) => event.headers[name])
  return { rows: [] as any[], held: new Map<string, Promise<void>>(), generateText: vi.fn() }
})
const save = (senderId: string, content: string) => {
  const row = { id: `m${rows.length}`, senderId, content, createdAt: new Date(rows.length) }
  rows.push(row)
  return row
}

vi.mock('ai', async (importOriginal) => ({ ...(await importOriginal<any>()), generateText }))
vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../server/utils/telegram', () => ({
  sendTelegramMessage: vi.fn(),
  sendTelegramAction: vi.fn()
}))
vi.mock('../../../../server/utils/shared-lock', () => ({
  waitForSharedLock: vi.fn(async (key: string) => {
    if (withoutLock) return null
    const previous = held.get(key)
    let release = () => {}
    held.set(key, new Promise<void>((resolve) => (release = resolve)))
    await previous
    return async () => release()
  })
}))
vi.mock('../../../../server/utils/services/chatService', () => ({
  chatService: {
    prepareAI: async () => ({
      google: () => ({}),
      modelName: 'flash',
      tools: {},
      systemInstruction: ''
    }),
    saveUserMessage: async ({ content }: any) => save('user-1', content),
    saveAiMessage: async ({ content }: any) => save('ai_agent', content),
    logLlmUsage: vi.fn()
  }
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: { findFirst: async () => ({ userId: 'user-1' }) },
    chatRoom: { findFirst: async () => ({ id: 'room-1', messages: [{ createdAt: new Date() }] }) },
    chatMessage: {
      findMany: async ({ where }: any) => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        return rows.filter(({ createdAt }) => createdAt <= where.createdAt.lte).reverse()
      }
    },
    webhookLog: { create: async ({ data }: any) => data, update: vi.fn() }
  }
}))

let withoutLock = false
const send = (text: string, id: number) =>
  (webhook as any)({
    headers: { 'x-telegram-bot-api-secret-token': 'test-secret' },
    body: { update_id: id, message: { text, chat: { id: 12345, type: 'private' } } }
  })
/** The texts that the model got for each request. */
const seen = () =>
  generateText.mock.calls.map(([{ messages }]) =>
    messages.map(({ content }: any) =>
      typeof content === 'string' ? content : content.map((part: any) => part.text).join('')
    )
  )

describe('Telegram messages sent right after each other (CW-1437)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rows.length = 0
    held.clear()
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test-secret'
    generateText.mockResolvedValue({ text: 'Done.', toolCalls: [], toolResults: [] })
  })

  it('answers the second one after the first one', async () => {
    withoutLock = false
    await Promise.all([send('Log an apple', 1), send('What time is it?', 2)])

    expect(seen()).toEqual([['Log an apple'], ['Log an apple', 'Done.', 'What time is it?']])
  })

  it('reads no later message without Redis either', async () => {
    withoutLock = true
    await Promise.all([send('Log an apple', 3), send('What time is it?', 4)])

    expect(seen().map((texts) => texts.length)).toContain(1)
    expect(seen()[0]).toEqual(['Log an apple'])
  })
})
