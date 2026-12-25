// @vitest-environment nuxt
import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { nextTick, ref } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import plugin from '../../../../app/plugins/cookie-consent.client'
import type { CookieChoice } from '../../../../shared/cookie-consent'

const { initialize, disableAnalytics, addIntegration, stop, refs } = vi.hoisted(() => ({
  initialize: vi.fn(),
  disableAnalytics: vi.fn(),
  addIntegration: vi.fn(),
  stop: vi.fn(),
  refs: { choice: null as any, cookie: null as any }
}))

vi.mock('@sentry/nuxt', () => ({
  getClient: () => ({ addIntegration }),
  replayIntegration: () => 'replay',
  getReplay: () => ({ stop })
}))
mockNuxtImport('useGtag', () => () => ({ initialize, disableAnalytics }))
mockNuxtImport('useCookie', () => () => refs.cookie)
mockNuxtImport('useState', () => () => refs.choice)

const reload = vi.fn()

function start(value: CookieChoice | null, inPage = value) {
  refs.choice = ref(inPage)
  refs.cookie = ref(value)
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

  it('follows the cookie when a cached page still says that the visitor accepted', () => {
    start('essential', 'all')

    expect(refs.choice.value).toBe('essential')
    expect(initialize).not.toHaveBeenCalled()
    expect(addIntegration).not.toHaveBeenCalled()
  })

  it('starts statistics and recordings when the visitor accepts', async () => {
    start(null)
    refs.choice.value = 'all'
    await nextTick()

    expect(initialize).toHaveBeenCalledOnce()
    await vi.waitFor(() => expect(addIntegration).toHaveBeenCalledWith('replay'))
    expect(reload).not.toHaveBeenCalled()
  })

  it.each(['this tab', 'another tab'])(
    'stops everything when consent is withdrawn in %s',
    async (tab) => {
      start('all')
      document.cookie = '_ga_ABC=1; path=/'
      sessionStorage.setItem('sentryReplaySession', '{}')
      if (tab === 'this tab') refs.choice.value = 'essential'
      else refs.cookie.value = 'essential'
      await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())

      expect(disableAnalytics).toHaveBeenCalledWith('G-M3CJW4RW5S')
      expect(stop).toHaveBeenCalledWith({ flush: false })
      expect(sessionStorage.getItem('sentryReplaySession')).toBeNull()
      expect(document.cookie).not.toContain('_ga')
    }
  )
})
