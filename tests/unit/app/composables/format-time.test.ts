// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { afterAll, describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { useFormat } from '../../../../app/composables/useFormat'
import { loadDateLocale, setDateLanguageSource } from '../../../../app/utils/date-locale'

mockNuxtImport('useAuth', () => () => ({ data: ref(null) }))

describe('formatTime of a stored time of day', () => {
  afterAll(() => setDateLanguageSource(() => 'en'))

  it.each([
    ['en', '6:00 PM'],
    ['de', '18:00'],
    ['hu', '18:00'],
    ['ja', '18:00']
  ])('follows the language %s', async (language, expected) => {
    await loadDateLocale(language)
    setDateLanguageSource(() => language)
    expect(useFormat().formatTime('18:00')).toBe(expected)
  })
  it('shows a stored time with a single digit hour', async () => {
    await loadDateLocale('de')
    setDateLanguageSource(() => 'de')
    expect(useFormat().formatTime('7:05')).toBe('07:05')
    expect(useFormat().formatTime('7:05:12')).toBe('07:05')
  })
})
