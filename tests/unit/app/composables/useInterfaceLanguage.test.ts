import { describe, expect, it } from 'vitest'
import { loadUiLocale } from '../../../../app/composables/useInterfaceLanguage'

describe('loadUiLocale', () => {
  it('returns en by default and loads individual Nuxt UI locale modules on demand', async () => {
    const en = await loadUiLocale('en')
    expect(en.code).toBe('en')

    const de = await loadUiLocale('de')
    expect(de.code).toBe('de')

    const zh = await loadUiLocale('zh')
    expect(zh.code).toBe('zh-CN')

    const fallback = await loadUiLocale('unknown')
    expect(fallback.code).toBe('en')
  })
})
