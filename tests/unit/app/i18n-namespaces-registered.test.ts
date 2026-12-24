import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Tolgee } from '@tolgee/web'
import { describe, expect, it } from 'vitest'
import { LAZY_LOCALES, loadLocaleMessages } from '../../../app/locale-messages'

const appDir = resolve(__dirname, '../../../app')
const i18nDir = join(appDir, 'i18n')
const plugin = readFileSync(join(appDir, 'plugins/tolgee.ts'), 'utf8')

const namespaces = (locale: string) =>
  readdirSync(join(i18nDir, locale))
    .filter((file) => /^[\w-]+\.json$/.test(file))
    .map((file) => file.replace(/\.json$/, ''))

describe('translation files', () => {
  it('every English namespace is part of the plugin', () => {
    const unregistered = namespaces('en').filter((ns) => !plugin.includes(`'en:${ns}': `))
    expect(unregistered).toEqual([])
  })

  it('every other language can be loaded, with all its namespaces', async () => {
    const locales = readdirSync(i18nDir).filter((locale) => locale !== 'en')
    expect([...LAZY_LOCALES].sort()).toEqual(locales.sort())

    for (const locale of locales) {
      const messages = await loadLocaleMessages(locale)
      expect(Object.keys(messages).sort()).toEqual(
        namespaces(locale)
          .map((ns) => `${locale}:${ns}`)
          .sort()
      )
    }
  })

  it('shows English for a language without translations', async () => {
    expect(await loadLocaleMessages('pt')).toEqual({})
  })

  it('switches language with the messages of pages opened later', async () => {
    const tolgee = Tolgee().init({
      language: 'en',
      fallbackLanguage: 'en',
      staticData: {
        'en:goals': { page_title: 'x' },
        'de:goals': async () => (await loadLocaleMessages('de'))['de:goals']!
      }
    })
    tolgee.on('pendingLanguage', ({ value }) => {
      void loadLocaleMessages(value).then((messages) => tolgee.addStaticData(messages))
    })
    await tolgee.run()
    await tolgee.changeLanguage('de')

    const common = (await loadLocaleMessages('de'))['de:common']!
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
