// @vitest-environment nuxt

import { mockNuxtImport } from '@nuxt/test-utils/runtime'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// CW-530: nothing may change the active translations before hydration has finished.
const { tolgee, ready } = vi.hoisted(() => ({
  tolgee: {
    run: vi.fn(() => Promise.resolve()),
    getLanguage: vi.fn(() => 'hu'),
    changeLanguage: vi.fn(() => Promise.resolve()),
    on: vi.fn(),
    addStaticData: vi.fn()
  },
  ready: [] as Array<() => void>
}))

vi.mock('@tolgee/web', () => {
  const builder = { use: () => builder, init: () => tolgee }
  return {
    Tolgee: () => builder,
    DevTools: () => ({}),
    LanguageDetector: () => ({}),
    LanguageStorage: () => ({})
  }
})
vi.mock('@tolgee/vue', () => ({ VueTolgee: {} }))

const { coaching, locale, impersonation } = vi.hoisted(() => ({
  coaching: { isCoachingMode: false },
  locale: { value: 'hu' },
  impersonation: { value: null as null | { impersonatedUserId: string } }
}))
mockNuxtImport('useCookie', () => (name: string) => (name === 'cw_locale' ? locale : impersonation))
mockNuxtImport('useCoachingStore', () => () => coaching)
mockNuxtImport('onNuxtReady', () => (callback: () => void) => ready.push(callback))
mockNuxtImport('useAuth', () => () => ({ data: { value: null } }))
mockNuxtImport('useUserStore', () => () => ({
  user: { uiLanguage: 'es', language: 'Spanish' },
  profile: null
}))

describe('tolgee plugin start-up (CW-530)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    locale.value = 'hu'
    coaching.isCoachingMode = false
    impersonation.value = null
    ready.length = 0
  })

  it('waits until the app is ready before running Tolgee or changing language', async () => {
    const hooks: Record<string, () => void> = {}
    const { default: plugin } = await import('../../../../app/plugins/tolgee')
    ready.length = 0

    await (plugin as any)({
      hook: (name: string, callback: () => void) => {
        hooks[name] = callback
      },
      vueApp: { use: vi.fn() }
    })
    hooks['app:mounted']?.()

    expect(tolgee.run).not.toHaveBeenCalled()
    expect(tolgee.changeLanguage).not.toHaveBeenCalled()

    ready.forEach((callback) => callback())

    expect(tolgee.run).toHaveBeenCalledTimes(1)
    expect(tolgee.changeLanguage).toHaveBeenCalledWith('es')
  })
})

it.each(['coach', 'admin'])(
  'keeps the signed-in %s language while viewing another account',
  async (mode) => {
    const { default: plugin } = await import('../../../../app/plugins/tolgee')
    ready.length = 0
    vi.clearAllMocks()
    locale.value = 'hu'
    coaching.isCoachingMode = mode === 'coach'
    impersonation.value = mode === 'admin' ? { impersonatedUserId: 'athlete' } : null
    await (plugin as any)({ vueApp: { use: vi.fn() } })
    ready.forEach((run) => run())
    await Promise.resolve()
    expect(tolgee.changeLanguage).not.toHaveBeenCalled()
    expect(locale.value).toBe('hu')
  }
)

it('registers only the resolved locale after the page modules for SSR', async () => {
  const { default: plugin } = await import('../../../../app/plugins/tolgee')
  for (const language of ['de', 'ja']) {
    locale.value = language
    const modules = new Set<string>()
    const hooks: Record<string, () => void> = {}
    await (plugin as any)({
      ssrContext: { modules },
      hook: (name: string, callback: () => void) => {
        hooks[name] = callback
      },
      vueApp: { use: vi.fn() }
    })
    modules.add('pages/dashboard.vue')
    hooks['app:rendered']!()
    expect([...modules]).toEqual(['pages/dashboard.vue', `locale-messages/${language}.ts`])
  }
})
