// @vitest-environment nuxt

import { computed } from 'vue'
import { Tolgee } from '@tolgee/web'
import { FormatIcu } from '@tolgee/format-icu'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAdminStatsI18n } from '../../../../app/composables/useAdminStatsI18n'
import { useCoachingI18n } from '../../../../app/composables/useCoachingI18n'
import { useConnectI18n } from '../../../../app/composables/useConnectI18n'
import { useResolvedTranslate } from '../../../../app/composables/useResolvedTranslate'

// Mock only Vue injection; every lookup uses the installed Tolgee implementation.
const bridge = vi.hoisted(() => ({ tolgee: undefined as any }))
vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({
    t: computed(
      () =>
        (...args: unknown[]) =>
          bridge.tolgee.t(...args)
    )
  })
}))

const composables = [
  ['useAdminStatsI18n', () => useAdminStatsI18n()],
  ['useCoachingI18n', () => useCoachingI18n()],
  ['useConnectI18n', () => useConnectI18n('strava')],
  ['useResolvedTranslate', () => useResolvedTranslate('test')]
] as const

describe.each(composables)('%s tr() (CW-915)', (_name, composable) => {
  beforeEach(async () => {
    vi.restoreAllMocks()
    bridge.tolgee = Tolgee()
      .use(FormatIcu())
      .init({
        language: 'es',
        staticData: { es: { status: 'status', empty: '', marker: 'missing' } }
      })
    await bridge.tolgee.run()
  })

  it.each([
    ['status', 'status'],
    ['empty', ''],
    ['marker', 'missing']
  ])('shows the translation of %s as is', (key, expected) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(composable().tr(key, 'Caller fallback')).toBe(expected)
    expect(warn).not.toHaveBeenCalled()
  })

  it('uses the fallback for a missing key and warns in development', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(composable().tr('absent', 'Caller fallback')).toBe('Caller fallback')
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('absent'))
  })
})
