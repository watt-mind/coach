import { it, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('getHeader', () => 'secret')
  vi.stubGlobal('readBody', async (event: any) => event.body)
  return {
    create: vi.fn(async ({ data }: any) => data),
    dispatch: vi.fn(),
    findFirst: vi.fn(),
    updateMany: vi.fn(),
    update: vi.fn(),
    send: vi.fn(),
    lookup: vi.fn(async () => null)
  }
})
vi.mock('../../../../server/utils/db', () => ({
  prisma: { webhookLog: mocks, integration: { findFirst: mocks.lookup } }
}))
vi.mock('../../../../server/utils/task-dispatcher', () => ({
  getTaskDriver: () => 'redis',
  dispatchTask: mocks.dispatch
}))
vi.mock('../../../../server/utils/telegram', () => ({ sendTelegramMessage: mocks.send }))
it('queues by chat and claims the oldest waiting update once even if jobs run out of order', async () => {
  vi.stubEnv('TELEGRAM_WEBHOOK_SECRET', 'secret')
  const webhook = (await import('../../../../server/api/integrations/telegram/webhook.post'))
    .default
  for (const update_id of [12, 11]) {
    expect(
      await webhook({
        body: { update_id, message: { text: 'hi', chat: { type: 'private', id: 42 } } }
      } as any)
    ).toEqual({ status: 'queued' })
  }
  expect(mocks.lookup).not.toHaveBeenCalled()
  expect(mocks.dispatch).toHaveBeenCalledWith(
    'telegram-reply',
    { chatId: '42' },
    expect.objectContaining({ concurrencyKey: '42' })
  )
  const { answerNextTelegramMessage } = await import('../../../../server/utils/telegram-coach')
  mocks.findFirst.mockResolvedValue(mocks.create.mock.calls[1]![0].data)
  mocks.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
  await answerNextTelegramMessage('42')
  await answerNextTelegramMessage('42')
  expect(mocks.findFirst).toHaveBeenCalledWith(
    expect.objectContaining({
      orderBy: { message: 'asc' },
      where: expect.objectContaining({ status: 'TELEGRAM_QUEUED' })
    })
  )
  expect(mocks.updateMany).toHaveBeenCalledWith({
    where: { id: 'telegram-update-11', status: 'TELEGRAM_QUEUED' },
    data: expect.objectContaining({ status: 'PROCESSING' })
  })
  expect(mocks.send).toHaveBeenCalledOnce()
  vi.unstubAllEnvs()
})
