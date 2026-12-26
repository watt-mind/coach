import { afterEach, describe, expect, it, vi } from 'vitest'
import { sendTelegramMessage, splitTelegramText } from '../../../../server/utils/telegram'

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

describe('long Telegram messages', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  const paragraph = (char: string, length: number) => `${char.repeat(length - 1)}.`

  it('sends the parts in order, cut at paragraphs', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token')
    const sent: string[] = []
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (_url: string, { body }: any) => sent.push(body.text))
    )
    const paragraphs = ['a', 'b', 'c'].map((char) => paragraph(char, 2500))

    await sendTelegramMessage('1', paragraphs.join('\n\n'))

    expect(sent).toEqual(paragraphs)
  })

  it.each([
    ['a text of exactly the limit', 'x'.repeat(4096), 1],
    ['words', 'word '.repeat(2000).trim(), 3],
    ['no gaps', 'x'.repeat(9000), 3],
    ['emoji', '\u{1F6B4}'.repeat(3000), 2]
  ])('loses nothing of %s', (_name, text, count) => {
    const parts = splitTelegramText(text)

    expect(parts).toHaveLength(count)
    expect(parts.every((part) => part.length <= 4096 && part.isWellFormed())).toBe(true)
    expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
  })
})
