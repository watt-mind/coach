// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import plugin from '../../../../app/plugins/cookie-consent.client'
import type { CookieChoice } from '../../../../shared/cookie-consent'

const { initialize, addIntegration, consent } = vi.hoisted(() => ({
  initialize: vi.fn(),
  addIntegration: vi.fn(),
  consent: { choice: null as any }
}))

vi.mock('@sentry/nuxt', () => ({
  getClient: () => ({ addIntegration }),
  replayIntegration: () => 'replay'
}))
mockNuxtImport('useGtag', () => () => ({ initialize }))
mockNuxtImport('useCookieConsent', () => () => consent)

const reload = vi.fn()

function start(value: CookieChoice | null) {
  consent.choice = ref(value)
  ;(plugin as any)({ runWithContext: (fn: () => void) => fn() })
}

describe('cookie consent plugin', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.spyOn(window.location, 'reload').mockImplementation(reload)
    document.cookie = '_ga=1; path=/'
    document.cookie = 'cw_locale=de; path=/'
  })

  it.each([null, 'essential'] as const)('starts nothing when the answer is %s', (value) => {
    start(value)

    expect(initialize).not.toHaveBeenCalled()
    expect(addIntegration).not.toHaveBeenCalled()
    expect(document.cookie).not.toContain('_ga')
    expect(document.cookie).toContain('cw_locale=de')
  })

  it('starts statistics and recordings when the visitor accepts', async () => {
    start(null)
    consent.choice.value = 'all'
    await nextTick()

    expect(initialize).toHaveBeenCalledOnce()
    expect(addIntegration).toHaveBeenCalledWith('replay')
    expect(reload).not.toHaveBeenCalled()
  })

  it('deletes the Google cookies and reloads when consent is withdrawn', async () => {
    start('all')
    document.cookie = '_ga_ABC=1; path=/'
    consent.choice.value = 'essential'
    await nextTick()

    expect(document.cookie).not.toContain('_ga')
    expect(reload).toHaveBeenCalledOnce()
  })
})
