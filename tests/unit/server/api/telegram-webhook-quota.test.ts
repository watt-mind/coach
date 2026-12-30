import { beforeEach, describe, expect, it, vi } from 'vitest'
import { checkQuota } from '../../../../server/utils/quotas/engine'
import { chatService } from '../../../../server/utils/services/chatService'
import { sendTelegramMessage } from '../../../../server/utils/telegram'
import { prisma } from '../../../../server/utils/db'
import webhook from '../../../../server/api/integrations/telegram/webhook.post'
import { claimPendingWebhookLogs } from '../../../../cli/worker/start'

const generateText = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: any) => fn)
  vi.stubGlobal('createError', (err: any) => Object.assign(new Error(err.message), err))
  vi.stubGlobal('setResponseStatus', (event: any, status: number) => (event.status = status))
  vi.stubGlobal('readBody', async (event: any) => event.body)
  vi.stubGlobal('getHeader', (event: any, name: string) => event.headers[name])
  return vi.fn()
})

vi.mock('../../../../server/utils/chat/open-turns', () => ({
  countOpenChatTurns: async () => 0
}))
vi.mock('ai', async (importOriginal) => ({ ...(await importOriginal<any>()), generateText }))
vi.mock('../../../../server/utils/quotas/engine', () => ({ checkQuota: vi.fn() }))
vi.mock('../../../../server/utils/telegram', () => ({
  sendTelegramMessage: vi.fn(),
  sendTelegramAction: vi.fn()
}))
vi.mock('../../../../server/utils/services/chatService', () => ({
  chatService: {
    prepareAI: vi.fn(async () => ({
      languageModel: {},
      modelSettings: { model: 'flash', modelId: 'gemini-3.1-flash-lite' },
      modelName: 'gemini-3.1-flash-lite',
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
    webhookLog: {
      create: vi.fn(async ({ data }: any) => data),
      update: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 0 })),
      count: vi.fn(async () => 0),
      deleteMany: vi.fn(async () => ({ count: 1 }))
    }
  }
}))

let updateId = 100
const send = (text: string, id = ++updateId) =>
  (webhook as any)({
    headers: { 'x-telegram-bot-api-secret-token': 'test-secret' },
    body: { update_id: id, message: { text, chat: { id: 12345, type: 'private' } } }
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

  it('records an exhausted delivery without regenerating or sending a second answer', async () => {
    vi.mocked(sendTelegramMessage).mockRejectedValueOnce(new Error('Telegram send failed (429)'))
    await send('hi', 987)
    expect(sendTelegramMessage).toHaveBeenCalledOnce()
    expect(generateText).toHaveBeenCalledOnce()
    expect(chatService.logLlmUsage).toHaveBeenCalledOnce()
    expect(prisma.webhookLog.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'FAILED', error: expect.stringContaining('429') })
      })
    )
  })
  it('checks the chat limit of the linked account and answers below it', async () => {
    await expect(send('what should I do today?')).resolves.toEqual({ status: 'processed' })

    expect(checkQuota).toHaveBeenCalledWith('user-1', 'chat', { reserved: 0 })
    expect(sendTelegramMessage).toHaveBeenCalledWith('12345', 'Rest today.')
  })

  it.each([
    ['minutes', 90, 'PRO', 'about 2 min.', true],
    ['hours', 3 * 3600 + 60, 'SUPPORTER', 'about 4 h.', true],
    ['one hour', 3600, null, 'about 1 h.', false]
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

  it('writes its own texts in the language of the athlete', async () => {
    const link = { userId: 'user-1', user: { uiLanguage: 'de', language: 'English' } }
    vi.mocked(prisma.integration.findFirst).mockResolvedValueOnce(link as any)
    generateText.mockRejectedValue(new Error('No model'))

    await send('hi')

    expect(sendTelegramMessage).toHaveBeenCalledExactlyOnceWith(
      '12345',
      expect.stringContaining('Etwas ist schiefgelaufen')
    )
  })

  it('keeps commands available at the limit', async () => {
    vi.mocked(checkQuota).mockRejectedValue(quotaError({}))
    await expect(send('/help')).resolves.toEqual({ status: 'help' })
  })
})

describe('POST /api/integrations/telegram/webhook repeated deliveries', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    process.env.TELEGRAM_WEBHOOK_SECRET = 'test-secret'
    vi.mocked(checkQuota).mockResolvedValue({ allowed: true } as any)
    generateText.mockResolvedValue({ text: 'Rest today.', toolCalls: [], toolResults: [] })
    const taken = new Set<string>()
    vi.mocked(prisma.webhookLog.create).mockImplementation((async ({ data }: any) => {
      if (taken.has(data.id)) throw Object.assign(new Error('Unique'), { code: 'P2002' })
      taken.add(data.id)
      return data
    }) as any)
    vi.mocked(prisma.webhookLog.deleteMany).mockImplementation((async ({ where }: any) => {
      taken.delete(where.id)
      return { count: 1 }
    }) as any)
  })

  it('answers an update once, however often it is delivered', async () => {
    const results = await Promise.all([send('log 500 ml', 7), send('log 500 ml', 7)])
    results.push(await send('log 500 ml', 7))

    expect(results.map((result: any) => result.status).sort()).toEqual([
      'duplicate',
      'duplicate',
      'processed'
    ])
    expect(chatService.saveUserMessage).toHaveBeenCalledTimes(1)
    expect(generateText).toHaveBeenCalledTimes(1)
    expect(sendTelegramMessage).toHaveBeenCalledTimes(1)
  })

  it('lets Telegram ask again while the first delivery is still being answered', async () => {
    await send('hi', 10)
    vi.mocked(prisma.webhookLog.count).mockResolvedValueOnce(1)

    await expect(send('hi', 10)).resolves.toEqual({ status: 'in_progress' })
    expect(generateText).toHaveBeenCalledTimes(1)
  })

  it('says so when the first delivery was cut off, and does not run it again', async () => {
    await send('hi', 11)
    vi.mocked(sendTelegramMessage).mockClear()
    vi.mocked(prisma.webhookLog.updateMany).mockResolvedValueOnce({ count: 1 })

    await expect(send('hi', 11)).resolves.toEqual({ status: 'duplicate' })
    expect(sendTelegramMessage).toHaveBeenCalledWith(
      '12345',
      expect.stringContaining('ask me again')
    )
    expect(generateText).toHaveBeenCalledTimes(1)
  })

  it('keeps an update that is being answered away from the webhook worker', async () => {
    await send('hi', 13)

    const { status } = vi.mocked(prisma.webhookLog.create).mock.lastCall![0].data
    const client = { $queryRaw: vi.fn(async () => []), $executeRaw: vi.fn() }
    await claimPendingWebhookLogs(client as any)
    const claimed = (client.$queryRaw.mock.lastCall as any)[0].sql.match(
      /WHERE "status" = '(\w+)'/
    )[1]
    expect(claimed).toBe('PENDING')
    expect(status).not.toBe(claimed)
  })

  it('tries the notice again when Telegram refuses it', async () => {
    await send('hi', 12)
    vi.mocked(prisma.webhookLog.updateMany).mockResolvedValueOnce({ count: 1 })
    vi.mocked(sendTelegramMessage).mockRejectedValueOnce(new Error('429'))

    await expect(send('hi', 12)).rejects.toThrow('429')
    expect(prisma.webhookLog.update).toHaveBeenLastCalledWith({
      where: { id: 'telegram-update-12' },
      data: { status: 'PROCESSING' },
      select: { id: true }
    })
  })

  it('takes a delivery again when the first one failed before anything was answered', async () => {
    vi.mocked(prisma.integration.findFirst).mockRejectedValueOnce(new Error('database is away'))

    await expect(send('hi', 8)).rejects.toThrow('database is away')
    await expect(send('hi', 8)).resolves.toEqual({ status: 'processed' })
  })

  it('logs a failed answer and gives the tools the room of the chat', async () => {
    generateText.mockRejectedValue(new Error('model is away'))
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(send('hi', 9)).resolves.toEqual({ status: 'processed' })

    expect(chatService.prepareAI).toHaveBeenCalledWith('user-1', 'room-1')
    expect(prisma.webhookLog.update).toHaveBeenCalledWith({
      where: { id: 'telegram-update-9' },
      data: expect.objectContaining({ status: 'FAILED', error: 'model is away' }),
      select: { id: true }
    })
  })
})
