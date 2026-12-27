import { expect, it, vi } from 'vitest'
import { runTelegramUpdate } from '../../../../server/utils/telegram-coach'

const mocks = vi.hoisted(() => ({ reply: vi.fn(), create: vi.fn(async () => ({ id: 'room' })) }))
vi.mock('../../../../server/utils/db', () => ({
  prisma: {
    integration: {
      findFirst: async () => ({
        userId: 'athlete',
        user: { uiLanguage: 'de', timezone: 'Europe/Berlin' }
      })
    },
    chatRoom: { findFirst: async () => null, create: mocks.create },
    webhookLog: { update: vi.fn() }
  }
}))
vi.mock('../../../../server/utils/telegram', () => ({
  sendTelegramMessage: mocks.reply,
  sendTelegramAction: vi.fn()
}))

it('writes help and the room timestamp in the athlete’s language and timezone', async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2026-03-08T23:15:00Z'))
    await runTelegramUpdate('update', { message: { chat: { id: 123 }, text: '/help' } }, false)
    expect
      .soft(mocks.reply)
      .toHaveBeenCalledWith('123', expect.stringContaining('Hilfe'), 'Markdown')
    expect(mocks.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ name: expect.stringMatching(/9\. März.*00:15/) })
      })
    )
  } finally {
    vi.useRealTimers()
  }
})
