import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  isLocalizedPublicPath,
  LOCALIZED_PUBLIC_PATHS,
  publicPathAlternates,
  publicPathForLocale,
  splitLocalePath
} from '#shared/public-locale'
import { UI_LOCALES } from '#shared/ui-locale'

const app = join(process.cwd(), 'app')
const pages = readdirSync(join(app, 'pages'), { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.vue'))
  .map((file) => ({ file, source: readFileSync(join(app, 'pages', file), 'utf8') }))

describe('public pages', () => {
  it('follow the colour mode of the visitor', () => {
    const forced = pages.filter(({ source }) => /colorMode: '(dark|light)'/.test(source))
    expect(forced.map(({ file }) => file)).toEqual([])
    for (const layout of ['public', 'share', 'simple', 'docs']) {
      const source = readFileSync(join(app, 'layouts', `${layout}.vue`), 'utf8')
      expect(source).not.toMatch(/colorMode\.preference|class: 'dark'/)
    }
  })

  it('have one address per language, English without a prefix', () => {
    expect(publicPathForLocale('/', 'en')).toBe('/')
    expect(publicPathForLocale('/', 'de')).toBe('/de')
    expect(publicPathForLocale('/pricing', 'ja')).toBe('/ja/pricing')
    expect(publicPathForLocale('/login', 'de')).toBe('/login')
  })

  it('read the language back from the address', () => {
    for (const path of LOCALIZED_PUBLIC_PATHS) {
      for (const locale of UI_LOCALES) {
        expect(splitLocalePath(publicPathForLocale(path, locale))).toEqual({
          path,
          locale: locale === 'en' ? null : locale
        })
      }
    }
    // Only a whole path segment is a language.
    expect(splitLocalePath('/italy')).toEqual({ path: '/italy', locale: null })
    expect(isLocalizedPublicPath('/dashboard')).toBe(false)
  })

  it('name every language version and a default for search engines', () => {
    const alternates = publicPathAlternates('/pricing')
    expect(alternates).toHaveLength(UI_LOCALES.length + 1)
    expect(alternates.at(-1)).toEqual({ hreflang: 'x-default', path: '/pricing' })
    expect(publicPathAlternates('/terms')).toEqual([])
  })

  it('take titles and main buttons from public.css', () => {
    const parts = ['public', 'share', 'landing', 'docs', 'auth'].flatMap((dir) =>
      readdirSync(join(app, 'components', dir), { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.vue') && !file.includes('EditorRail'))
        .map((file) => ({ file, source: readFileSync(join(app, 'components', dir, file), 'utf8') }))
    )
    const signedOut = pages.filter(({ source }) =>
      /layout: '(public|share|simple|docs)'/.test(source)
    )
    expect(signedOut.length).toBeGreaterThan(20)

    const found = [...parts, ...signedOut].flatMap(({ file, source }) => {
      const template = source.slice(source.indexOf('<template>'))
      const titles = [...template.matchAll(/<h1\b[^>]*>/g)].map(([tag]) => tag)
      return [
        ...(file === 'Hero.vue' ? [] : titles).filter((tag) => !/public-title|sr-only/.test(tag)),
        ...(template.match(/\bmin-h-1[234]\b[^"]*px-\d/g) ?? [])
      ].map((what) => `${file}: ${what}`)
    })
    expect(found).toEqual([])
  })
})
