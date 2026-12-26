import { it, expect, vi } from 'vitest'
const db = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findMany: vi.fn(async () => []),
  updateMany: vi.fn(async (_args: any) => ({ count: 1 })),
  update: vi.fn(),
  lookup: vi.fn(),
  send: vi.fn()
}))
vi.mock('../../../../server/utils/db', () => ({
  prisma: { webhookLog: db, integration: { findFirst: db.lookup } }
}))
vi.mock('../../../../server/utils/telegram', () => ({ sendTelegramMessage: db.send }))
it('requeues the original update ahead of later messages until the third failure', async () => {
  const { answerNextTelegramMessage } = await import('../../../../server/utils/telegram-coach')
  const row = {
    id: 'telegram-update-12',
    message: '0000000000000012',
    payload: { chatId: '42', text: 'hello' },
    status: 'TELEGRAM_QUEUED'
  }
  db.findFirst.mockImplementation(async () => ({ ...row }))
  db.update.mockImplementation(async ({ data }) => Object.assign(row, data))
  db.updateMany.mockImplementation(async ({ data }: any) => {
    Object.assign(row, data)
    return { count: 1 }
  })
  db.lookup.mockRejectedValue(new Error('offline'))
  for (let i = 1; i <= 2; i++) {
    await expect(answerNextTelegramMessage('42')).rejects.toThrow('offline')
    expect(row).toMatchObject({
      status: 'TELEGRAM_QUEUED',
      message: '0000000000000012',
      payload: { attempts: i }
    })
    expect(db.send).not.toHaveBeenCalled()
  }
  await answerNextTelegramMessage('42')
  expect(row.status).toBe('FAILED')
  expect(db.send).toHaveBeenCalledExactlyOnceWith('42', expect.stringMatching(/try again/i))
})

it('does not strand an update on the last available job attempt', async () => {
  vi.clearAllMocks()
  const { answerNextTelegramMessage } = await import('../../../../server/utils/telegram-coach')
  db.findFirst.mockResolvedValueOnce({
    id: 'job',
    message: '13',
    payload: { chatId: '42', text: 'hello' }
  })
  db.lookup.mockRejectedValueOnce(new Error('offline'))
  await answerNextTelegramMessage('42', { attemptNumber: 3, maxAttempts: 3 })
  expect(db.updateMany).toHaveBeenLastCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: 'FAILED' }) })
  )
  expect(db.send).toHaveBeenCalledExactlyOnceWith('42', expect.stringMatching(/try again/i))
})
it('does not requeue an update after delivery has started', async () => {
  vi.clearAllMocks()
  const { answerNextTelegramMessage } = await import('../../../../server/utils/telegram-coach')
  db.findFirst.mockResolvedValueOnce({
    id: 'job',
    message: '14',
    payload: { chatId: '42', text: 'hello' }
  })
  db.lookup.mockResolvedValueOnce(null)
  db.send.mockRejectedValueOnce(new Error('timeout'))
  await answerNextTelegramMessage('42')
  expect(db.updateMany).toHaveBeenLastCalledWith(
    expect.objectContaining({
      data: expect.objectContaining({ status: 'FAILED', error: 'timeout' })
    })
  )
  expect(db.send).toHaveBeenCalledOnce()
})
