import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'

import { loadUiLocale } from '../../../../app/composables/useInterfaceLanguage'

vi.stubGlobal('shallowRef', shallowRef)
vi.mock('@tolgee/vue', () => ({ useTolgee: () => ({ value: { getLanguage: () => 'en' } }) }))

describe('loadUiLocale', () => {
  it('loads individual Nuxt UI locale modules on demand', async () => {
    const de = await loadUiLocale('de')
    expect(de.code).toBe('de')

    const zh = await loadUiLocale('zh')
    expect(zh.code).toBe('zh-CN')

    const fallback = await loadUiLocale('en')
    expect(fallback.code).toBe('en')
  })
})
