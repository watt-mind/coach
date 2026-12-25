// @vitest-environment nuxt

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import DeveloperPage from '../../../../app/pages/settings/developer.vue'
import AppsPage from '../../../../app/pages/settings/apps.vue'

const { coaching } = vi.hoisted(() => ({ coaching: { isCoachingMode: false } }))
mockNuxtImport('useCoachingStore', () => () => coaching)
vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))

const responses: Record<string, unknown[]> = {
  '/api/settings/api-keys': [
    { id: 'key-1', name: 'My key', prefix: 'cw_', createdAt: '2026-01-01' }
  ],
  '/api/oauth/consents': [
    { id: 'c-1', scopes: [], createdAt: '2026-01-01', app: { id: 'app-1', name: 'My app' } }
  ]
}
vi.stubGlobal('$fetch', async (url: string) => responses[url] ?? [])

const mount = async (page: any) => {
  const wrapper = await mountSuspended(page, {
    shallow: false,
    global: { stubs: { SettingsConnectedApps: true, UModal: true } }
  })
  await vi.waitFor(async () => {
    await flushPromises()
    expect(wrapper.text()).toMatch(/My (key|app)|dev_keys_coaching_mode/)
  })
  return wrapper
}

describe('revoking access in athlete mode', () => {
  afterEach(() => {
    coaching.isCoachingMode = false
  })

  it.each([
    [false, true],
    [true, false]
  ])('athlete mode %s: revoking an API key is offered: %s', async (athleteMode, offered) => {
    coaching.isCoachingMode = athleteMode
    const wrapper = await mount(DeveloperPage)
    expect(wrapper.find('[data-testid="api-keys"] button').exists()).toBe(offered)
  })

  it.each([
    [false, true],
    [true, false]
  ])('athlete mode %s: disconnecting an app is offered: %s', async (athleteMode, offered) => {
    coaching.isCoachingMode = athleteMode
    const wrapper = await mount(AppsPage)
    expect(/apps_disconnect|Disconnect/.test(wrapper.text())).toBe(offered)
  })
})
