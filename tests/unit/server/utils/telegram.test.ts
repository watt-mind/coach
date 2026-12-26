import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { sendTelegramMessage, splitTelegramText } from '../../../../server/utils/telegram'

const transport = vi.hoisted(() => vi.fn())
vi.mock('ofetch', () => ({ ofetch: transport }))
beforeEach(() => {
  transport.mockReset()
})
describe('sendTelegramMessage', () => {
  it('uses the worker transport without a Nuxt global', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test')
    vi.stubGlobal('$fetch', undefined)
    transport.mockResolvedValue({ ok: true })
    await sendTelegramMessage(1, 'hi')
    expect(transport).toHaveBeenCalledOnce()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("throws an error with only the status and Telegram's description", async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    transport.mockRejectedValue(
      Object.assign(new Error('[POST] "https://api.example/request": 400 Bad Request'), {
        statusCode: 400,
        data: { description: 'Bad Request: chat not found' }
      })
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

  it('retries only the explicitly refused part and stops after three attempts', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test')
    const refused = { statusCode: 429, data: { ok: false, parameters: { retry_after: 0 } } }
    const send = vi.fn().mockResolvedValueOnce({ ok: true }).mockRejectedValue(refused)
    transport.mockImplementation(send)
    await expect(sendTelegramMessage(1, 'a'.repeat(4096) + 'b')).rejects.toThrow('429')
    expect(send.mock.calls.map(([, options]) => options.body.text)).toEqual([
      'a'.repeat(4096),
      'b',
      'b',
      'b'
    ])
  })
  it('continues the same answer after the rejected part succeeds', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test')
    const send = vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce({
        statusCode: 429,
        data: { ok: false, parameters: { retry_after: 0 } }
      })
      .mockResolvedValue({ ok: true })
    transport.mockImplementation(send)
    await sendTelegramMessage(1, 'a'.repeat(4096) + 'b'.repeat(4096) + 'c')
    expect(send.mock.calls.map(([, options]) => options.body.text[0])).toEqual(['a', 'b', 'b', 'c'])
  })
  it('does not resend after an ambiguous transport failure', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test')
    const send = vi.fn().mockRejectedValue(new Error('timeout'))
    transport.mockImplementation(send)
    await expect(sendTelegramMessage(1, 'hi')).rejects.toThrow()
    expect(send).toHaveBeenCalledOnce()
  })
  const paragraph = (char: string, length: number) => `${char.repeat(length - 1)}.`

  it('sends the parts in order, cut at paragraphs', async () => {
    vi.stubEnv('TELEGRAM_BOT_TOKEN', 'test-token')
    const sent: string[] = []
    transport.mockImplementation(async (_url: string, { body }: any) => sent.push(body.text))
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
