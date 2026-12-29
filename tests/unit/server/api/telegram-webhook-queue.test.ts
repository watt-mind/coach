import { it, expect, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  vi.stubGlobal('defineEventHandler', (fn: unknown) => fn)
  vi.stubGlobal('getHeader', () => 'secret')
  vi.stubGlobal('readBody', async (event: any) => event.body)
  return {
    create: vi.fn(async ({ data }: any) => data),
    dispatch: vi.fn(),
    $queryRaw: vi.fn(async (..._args: any[]): Promise<any[]> => []),
    findFirst: vi.fn(),
    findMany: vi.fn(async (_args: any): Promise<any[]> => []),
    updateMany: vi.fn(),
    update: vi.fn(),
    send: vi.fn(),
    lookup: vi.fn(async () => null)
  }
})
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    $queryRaw: mocks.$queryRaw,
    webhookLog: mocks,
    integration: { findFirst: mocks.lookup }
  }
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

it('closes abandoned replies before the next message and does not close a renewed lease', async () => {
  vi.clearAllMocks()
  const { answerNextTelegramMessage } = await import('../../../../server/utils/telegram-coach')
  mocks.findFirst.mockResolvedValue(null)
  const old = new Date(Date.now() - 600000)
  mocks.findMany.mockResolvedValueOnce(
    ['abandoned', 'renewed'].map((id) => ({ id, processedAt: old, payload: { chatId: '42' } }))
  )
  mocks.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 })
  await answerNextTelegramMessage('42')
  expect(mocks.findMany.mock.calls[0]![0].where).toMatchObject({
    status: 'PROCESSING',
    provider: 'telegram',
    payload: { path: ['chatId'], equals: '42' },
    OR: [{ processedAt: { lt: expect.any(Date) } }, expect.anything()]
  })
  expect(mocks.updateMany).toHaveBeenCalledWith(
    expect.objectContaining({
      where: expect.objectContaining({ id: 'renewed', status: 'PROCESSING', processedAt: old }),
      data: expect.objectContaining({ status: 'FAILED' })
    })
  )
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith('42', expect.stringContaining('interrupted'))
  expect(mocks.send.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.findFirst.mock.invocationCallOrder[0]!
  )
  // Only for the language of the notice
  expect(mocks.lookup).toHaveBeenCalledTimes(1)
})

it('sweeps a bounded set of abandoned chats without another job', async () => {
  vi.clearAllMocks()
  const { recoverInterruptedTelegramReplies } =
    await import('../../../../server/utils/telegram-recovery')
  mocks.findMany.mockResolvedValueOnce([
    { id: 'stale', processedAt: null, payload: { chatId: '7' } }
  ])
  mocks.updateMany.mockResolvedValueOnce({ count: 1 })
  await recoverInterruptedTelegramReplies()
  expect(mocks.findMany).toHaveBeenCalledWith(
    expect.objectContaining({
      take: 25,
      where: expect.objectContaining({
        provider: 'telegram',
        status: 'PROCESSING',
        OR: [expect.anything(), { processedAt: null, createdAt: { lt: expect.any(Date) } }]
      })
    })
  )
  expect(mocks.send).toHaveBeenCalledExactlyOnceWith('7', expect.stringContaining('interrupted'))
})
it('renews a live claim and stops renewal when the reply is complete', async () => {
  vi.clearAllMocks()
  const { answerNextTelegramMessage } = await import('../../../../server/utils/telegram-coach')
  vi.useFakeTimers()
  try {
    mocks.findFirst.mockResolvedValueOnce({ id: 'busy', payload: { chatId: '42', text: 'hello' } })
    mocks.updateMany.mockResolvedValue({ count: 1 })
    let finish!: () => void
    mocks.lookup.mockImplementationOnce(
      () =>
        new Promise<null>((resolve) => {
          finish = () => resolve(null)
        })
    )
    const answering = answerNextTelegramMessage('42')
    await vi.advanceTimersByTimeAsync(31000)
    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: { id: 'busy', status: 'PROCESSING' },
      data: { processedAt: expect.any(Date) }
    })
    finish()
    await answering
    await vi.advanceTimersByTimeAsync(60000)
    expect(mocks.updateMany).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

it('wakes stranded chats with fresh job IDs, closes expired rows only once and skips empty jobs', async () => {
  vi.clearAllMocks()
  const { recoverInterruptedTelegramReplies } =
    await import('../../../../server/utils/telegram-recovery')
  const { answerNextTelegramMessage } = await import('../../../../server/utils/telegram-coach')
  vi.useFakeTimers()
  try {
    const chats = [
      { chatId: '42', waiting: true, expired: false },
      { chatId: '43', waiting: false, expired: true }
    ]
    mocks.$queryRaw.mockResolvedValueOnce(chats).mockResolvedValueOnce(chats)
    mocks.updateMany.mockResolvedValueOnce({ count: 2 }).mockResolvedValueOnce({ count: 0 })
    for (let i = 0; i < 2; i++) await recoverInterruptedTelegramReplies()
    expect(mocks.dispatch).toHaveBeenCalledTimes(2)
    const [first, second] = mocks.dispatch.mock.calls
    expect(first).toEqual([
      'telegram-reply',
      { chatId: '42' },
      expect.objectContaining({ concurrencyKey: '42', id: expect.any(String) })
    ])
    expect(first![2].id).not.toEqual(second![2].id)
    const expiry = new Date(Date.now() - 3600000)
    expect(mocks.$queryRaw.mock.calls[0]).toContainEqual(new Date(Date.now() - 120000))
    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: 'TELEGRAM_QUEUED',
          createdAt: { lt: expiry },
          payload: { path: ['chatId'], equals: '43' }
        }),
        data: expect.objectContaining({ status: 'FAILED' })
      })
    )
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(
      '43',
      expect.stringContaining('Nothing was changed')
    )
    mocks.findFirst.mockResolvedValueOnce(null)
    await answerNextTelegramMessage('42')
    expect(mocks.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ createdAt: { gte: expiry } }) })
    )
    expect(mocks.lookup).toHaveBeenCalledTimes(1)
    expect(mocks.dispatch).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})
