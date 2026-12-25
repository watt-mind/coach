import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Tolgee } from '@tolgee/web'
import { describe, expect, it } from 'vitest'
import {
  ALL_LOCALES,
  I18N_NAMESPACES,
  LAZY_LOCALES,
  loadLocaleMessages
} from '../../../app/locale-messages'
import { mergeTranslationFallback } from '../../../shared/i18n-fallback'

const appDir = resolve(__dirname, '../../../app')
const i18nDir = join(appDir, 'i18n')

const namespaces = (locale: string) =>
  readdirSync(join(i18nDir, locale))
    .filter((file) => /^[\w-]+\.json$/.test(file))
    .map((file) => file.replace(/\.json$/, ''))

describe('translation files', () => {
  it('every English namespace is registered in I18N_NAMESPACES', () => {
    const registered = new Set<string>(I18N_NAMESPACES)
    const unregistered = namespaces('en').filter((ns) => !registered.has(ns))
    expect(unregistered).toEqual([])
  })

  it('every language can be loaded lazily, with all its namespaces', async () => {
    const locales = readdirSync(i18nDir).filter((locale) => locale !== 'en')
    expect([...LAZY_LOCALES].sort()).toEqual(locales.sort())
    expect([...ALL_LOCALES].sort()).toEqual(['en', ...locales].sort())

    const expectedNamespaces = namespaces('en')
    for (const locale of ALL_LOCALES) {
      const messages = await loadLocaleMessages(locale)
      expect(Object.keys(messages).sort()).toEqual(
        expectedNamespaces.map((ns) => `${locale}:${ns}`).sort()
      )
    }
  })

  it('merges missing English fallback keys without overwriting translated keys', () => {
    const merged = mergeTranslationFallback(
      { title: 'Title', nested: { a: 'A', b: 'B' }, missing: 'Fallback' },
      { title: 'Titel', nested: { a: 'A-de' } }
    )
    expect(merged).toEqual({
      title: 'Titel',
      nested: { a: 'A-de', b: 'B' },
      missing: 'Fallback'
    })
  })

  it('shows English for a language without translations', async () => {
    expect(await loadLocaleMessages('pt')).toEqual({})
  })

  it('switches language with the messages of pages opened later without loading English', async () => {
    let enLoaderCalls = 0
    const tolgee = Tolgee().init({
      language: 'de',
      staticData: {
        'de:goals': { page_title: 'Ziele' },
        'en:goals': async () => {
          enLoaderCalls++
          return { page_title: 'Goals' }
        },
        'fr:goals': async () => (await loadLocaleMessages('fr'))['fr:goals']!
      }
    })
    tolgee.on('pendingLanguage', ({ value }) => {
      void loadLocaleMessages(value).then((messages) => tolgee.addStaticData(messages))
    })
    await tolgee.run()
    expect(enLoaderCalls).toBe(0)

    await tolgee.changeLanguage('fr')
    expect(enLoaderCalls).toBe(0)

    const common = (await loadLocaleMessages('fr'))['fr:common']!
    const [key, text] = Object.entries(common).find(([, value]) => !value.includes('{'))!
    expect(tolgee.t({ key, ns: 'common' })).toBe(text)
  })

  it('select options translate the label, never the value', () => {
    const offenders = readdirSync(appDir, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.vue'))
      .filter((file) =>
        /label: t\.value\([^)]*\), value: t\.value\(/.test(readFileSync(join(appDir, file), 'utf8'))
      )
    expect(offenders).toEqual([])
  })
})
