import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SERVER_MESSAGES, findServerMessage } from '../../../shared/server-messages'
import { addErrorCode } from '../../../server/utils/error-codes'

function serverSource(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return serverSource(path)
    return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [readFileSync(path, 'utf8')] : []
  })
}

const messageFile = (language: string) =>
  JSON.parse(readFileSync(`app/i18n/${language}/server-errors.json`, 'utf8')) as Record<
    string,
    string
  >

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()

describe('server messages (CW-1176)', () => {
  it('matches only texts the server still writes, so a reworded one cannot lose its code', () => {
    const source = serverSource('server').join('\n')
    const fitImport = readFileSync('trigger/ingest-fit-file.ts', 'utf8')
    const gone = Object.entries(SERVER_MESSAGES).filter(([code, english]) => {
      // Chat answers are written in the athlete's language, by their code.
      if (source.includes(`answerText(locale, '${code}'`)) return false
      if (source.includes(`answerText(answerLocale, '${code}'`)) return false
      if (code.startsWith('telegram_') && source.includes(`'${code}'`)) return false
      const parts = english
        .split(/\{\w+\}/)
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      const producer = code.startsWith('fit_import_') ? fitImport : source
      return !new RegExp(parts.join('\\$\\{[^`]+?\\}')).test(producer)
    })

    expect(gone.map(([code]) => code)).toEqual([])
  })

  it('keeps one interval-generation warning per locale in server messages', () => {
    for (const language of readdirSync('app/i18n')) {
      const chat = JSON.parse(readFileSync(`app/i18n/${language}/chat.json`, 'utf8'))
      expect(messageFile(language).chat_intervals_failed, language).toBeTruthy()
      expect(chat, language).not.toHaveProperty('planned_generation_start_failed')
    }
  })

  it('has every code in every language, with the same placeholders', () => {
    expect(messageFile('en')).toEqual(SERVER_MESSAGES)

    for (const language of readdirSync('app/i18n')) {
      const messages = messageFile(language)
      expect(Object.keys(messages), language).toEqual(Object.keys(SERVER_MESSAGES))
      for (const [code, english] of Object.entries(SERVER_MESSAGES)) {
        const used = placeholders(messages[code]!)
        expect(
          used.every((name) => placeholders(english).includes(name)),
          `${language} ${code}`
        ).toBe(true)
      }
    }
  })

  it('reads the values back out of a filled-in message', () => {
    expect(findServerMessage('Unsupported audio type: audio/x-foo')).toEqual({
      code: 'audio_type_unsupported',
      params: { type: 'audio/x-foo' }
    })
    expect(findServerMessage('Something nobody listed')).toBeNull()
  })
})

describe('addErrorCode (CW-1176)', () => {
  const error = (extra: Record<string, unknown> = {}) => ({
    message: 'Share link has expired',
    statusCode: 410,
    ...extra
  })

  it('adds the code and leaves the message as it was', () => {
    const thrown: any = error({ data: { retry: false } })
    addErrorCode(thrown)

    expect(thrown.message).toBe('Share link has expired')
    expect(thrown.data).toEqual({ retry: false, code: 'share_link_expired' })
  })

  it.each([
    ['a code the thrower set', { data: { code: 'OWN_CODE' } }],
    ['validation issues', { data: [{ path: ['name'] }] }],
    ['an unexpected error', { unhandled: true }]
  ])('leaves %s alone', (_name, extra) => {
    const thrown: any = error(extra)
    addErrorCode(thrown)

    expect(thrown.data).toEqual((extra as any).data)
  })
})

it('identifies the workout with unresolved units in every language', () => {
  for (const language of readdirSync('app/i18n')) {
    expect(messageFile(language).workout_unresolved, language).toContain('{title}')
  }
})

it.each(['nutrition_day_updated', 'nutrition_day_created'] as const)(
  'identifies the affected day in %s',
  (code) => {
    for (const language of readdirSync('app/i18n')) {
      expect(messageFile(language)[code], language).toContain('{date}')
    }
  }
)
