import { UI_LOCALES, type UiLocale } from './ui-locale'

/**
 * Public pages that exist once per language: English at the bare path, every other language
 * under its prefix (`/pricing`, `/de/pricing`). Search engines can only list a translation
 * that has an address of its own. Add a page here once it is translated completely.
 */
export const LOCALIZED_PUBLIC_PATHS = ['/', '/pricing', '/works-with', '/support'] as const

export const PREFIXED_LOCALES = UI_LOCALES.filter((locale) => locale !== 'en')

const PREFIX = new RegExp(`^/(${PREFIXED_LOCALES.join('|')})(?=/|$)`)

/** The path without its language prefix, and the language the prefix names. */
export function splitLocalePath(path: string): { path: string; locale: UiLocale | null } {
  const match = path.match(PREFIX)
  if (!match) return { path, locale: null }
  return { path: path.slice(match[0].length) || '/', locale: match[1] as UiLocale }
}

export function isLocalizedPublicPath(path: string): boolean {
  return (LOCALIZED_PUBLIC_PATHS as readonly string[]).includes(path)
}

/** The address of a public page in a language. Other paths are returned as they are. */
export function publicPathForLocale(path: string, locale: string): string {
  if (locale === 'en' || !isLocalizedPublicPath(path)) return path
  return `/${locale}${path === '/' ? '' : path}`
}

/** One entry per language plus `x-default`, for `<link rel="alternate">` and the sitemap. */
export function publicPathAlternates(path: string): { hreflang: string; path: string }[] {
  if (!isLocalizedPublicPath(path)) return []
  return [
    ...UI_LOCALES.map((locale) => ({ hreflang: locale, path: publicPathForLocale(path, locale) })),
    { hreflang: 'x-default', path }
  ]
}
