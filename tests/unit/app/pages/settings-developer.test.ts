// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended, registerEndpoint } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import DeveloperPage from '../../../../app/pages/settings/developer.vue'

vi.mock('@tolgee/vue', () => import('../../mocks/tolgee-en'))

const { loadKeys, store } = vi.hoisted(() => ({
  loadKeys: vi.fn(() => []),
  store: { isCoachingMode: false }
}))
mockNuxtImport('useCoachingStore', () => () => store)
registerEndpoint('/api/settings/api-keys', loadKeys)

describe('API keys in the developer settings (CW-1250)', () => {
  afterEach(() => void loadKeys.mockClear())

  const mountPage = async () => {
    const wrapper = await mountSuspended(DeveloperPage)
    await flushPromises()
    return wrapper
  }

  it('are not requested while acting as an athlete, with the reason', async () => {
    store.isCoachingMode = true
    const wrapper = await mountPage()

    expect(loadKeys).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('dev_keys_coaching_mode')
  })

  it('are loaded for the own account', async () => {
    store.isCoachingMode = false
    const wrapper = await mountPage()

    await vi.waitFor(() => expect(loadKeys).toHaveBeenCalledTimes(1))
    expect(wrapper.text()).not.toContain('dev_keys_coaching_mode')
  })
})
