import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkQuota } from '../../../../server/utils/quotas/engine'
import { chatService } from '../../../../server/utils/services/chatService'
import { sendTelegramMessage } from '../../../../server/utils/telegram'
import webhook from '../../../../server/api/integrations/telegram/webhook.post'

const generateText = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('getHeader', (event: any, name: string) => event.headers[name])
  return vi.fn()
})

vi.mock('ai', async (importOriginal) => ({ ...(await importOriginal<any>()), generateText }))
vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../server/utils/telegram', () => ({
  sendTelegramMessage: vi.fn(),
  sendTelegramAction: vi.fn()
}))
vi.mock('../../../../server/utils/services/chatService', () => ({
  chatService: {
    prepareAI: vi.fn(async () => ({
      google: () => ({}),
      modelName: 'flash',
      tools: {},
      systemInstruction: ''
    })),
    saveUserMessage: vi.fn(),
    saveAiMessage: vi.fn(async () => ({ id: 'msg-ai' })),
    logLlmUsage: vi.fn()
  }
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: { findFirst: vi.fn(async () => ({ userId: 'user-1' })) },
    chatRoom: {
      findFirst: vi.fn(async () => ({ id: 'room-1', messages: [{ createdAt: new Date() }] }))
    },
    chatMessage: { findMany: vi.fn(async () => []) },
    webhookLog: { create: vi.fn() }
  }
}))

const send = (text: string) =>
  (webhook as any)({
    headers: { 'x-telegram-bot-api-secret-token': 'test-secret' },
    body: { message: { text, chat: { id: 12345 } } }
  })

const quotaError = (data: object) =>
  Object.assign(new Error('Quota exceeded'), { statusCode: 429, data })

describe('POST /api/integrations/telegram/webhook chat limit (CW-1100)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test-secret'
    vi.mocked(checkQuota).mockResolvedValue({ allowed: true } as any)
    generateText.mockResolvedValue({ text: 'Rest today.', toolCalls: [], toolResults: [] })
  })

  it('checks the chat limit of the linked account and answers below it', async () => {
    await expect(send('what should I do today?')).resolves.toEqual({ status: 'processed' })

    expect(checkQuota).toHaveBeenCalledWith('user-1', 'chat')
    expect(sendTelegramMessage).toHaveBeenCalledWith('12345', 'Rest today.')
  })

  it.each([
    ['minutes', 90, 'PRO', 'about 2 minutes', true],
    ['hours', 3 * 3600 + 60, 'SUPPORTER', 'about 4 hours', true],
    ['one hour', 3600, null, 'about 1 hour.', false]
  ])(
    'replies with the wait in %s instead of answering',
    async (_name, retryAfterSeconds, requiredTier, wait, offersUpgrade) => {
      vi.mocked(checkQuota).mockRejectedValue(quotaError({ retryAfterSeconds, requiredTier }))

      await expect(send('what should I do today?')).resolves.toEqual({ status: 'quota_exceeded' })

      expect(sendTelegramMessage).toHaveBeenCalledTimes(1)
      const reply = vi.mocked(sendTelegramMessage).mock.calls[0]![1]
      expect(reply).toContain('chat limit')
      expect(reply).toContain(wait)
      expect(reply.includes('Settings > Billing')).toBe(offersUpgrade)
      expect(generateText).not.toHaveBeenCalled()
      expect(chatService.saveUserMessage).not.toHaveBeenCalled()
    }
  )

  it('keeps commands available at the limit', async () => {
    vi.mocked(checkQuota).mockRejectedValue(quotaError({}))
    await expect(send('/help')).resolves.toEqual({ status: 'help' })
  })
})
