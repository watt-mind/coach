import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const i18nDir = resolve(__dirname, '../../../app/i18n')

function flatten(value: object, prefix = ''): [string, string][] {
  return Object.entries(value).flatMap(([key, child]): [string, string][] =>
    typeof child === 'object' && child !== null
      ? flatten(child, `${prefix}${key}.`)
      : [[prefix + key, String(child)]]
  )
}

const load = (language: string) =>
  new Map(
    readdirSync(join(i18nDir, language)).flatMap((file) =>
      flatten(JSON.parse(readFileSync(join(i18nDir, language, file), 'utf8'))).map(
        ([key, text]) => [`${file.replace(/\.json$/, '')}:${key}`, text] as const
      )
    )
  )

// Admin pages stay in English.
const isAdmin = (key: string) => key.startsWith('admin')

/**
 * In ICU messages a single `'` right before one of these characters starts a
 * quoted part: the apostrophe disappears, and so may the next one, or a placeholder.
 */
const startsIcuQuote = (text: string) => /'[{}<>]/.test(text.replaceAll("''", ''))

const english = load('en')

describe('translation messages', () => {
  it('recognises an apostrophe that ICU reads as a quote', () => {
    expect(startsIcuQuote("<span class='a'>x</span>")).toBe(true)
    expect(startsIcuQuote("l'{name}")).toBe(true)
    expect(startsIcuQuote("l''{name}")).toBe(false)
    expect(startsIcuQuote('<span class="a">l’{name}</span>')).toBe(false)
  })

  it.each(readdirSync(i18nDir))('%s has no apostrophe that ICU reads as a quote', (language) => {
    const broken = [...load(language)].filter(([, text]) => startsIcuQuote(text))
    expect(broken.map(([key]) => key)).toEqual([])
  })

  it.each(readdirSync(i18nDir).filter((language) => language !== 'en'))(
    '%s has the same keys as English',
    (language) => {
      const translated = load(language)
      const missing = [...english.keys()].filter((key) => !isAdmin(key) && !translated.has(key))
      const leftover = [...translated.keys()].filter((key) => !english.has(key))
      expect({ missing, leftover }).toEqual({ missing: [], leftover: [] })
    }
  )
})
