import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendTelegramMessage } from '../../../../server/utils/telegram'

describe('sendTelegramMessage', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("throws an error with only the status and Telegram's description", async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal(
      '$fetch',
      vi.fn().mockRejectedValue(
        Object.assign(new Error('[POST] "https://api.example/request": 400 Bad Request'), {
          statusCode: 400,
          data: { description: 'Bad Request: chat not found' }
        })
      )
    )

    const error = await sendTelegramMessage('1', 'hi').catch((e) => e)

    expect(error.message).toBe('Telegram send failed (400): Bad Request: chat not found')
    expect(error.cause).toBeUndefined()
  })
})
