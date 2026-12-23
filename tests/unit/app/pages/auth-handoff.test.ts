// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import HandoffPage from '../../../../app/pages/auth/handoff.vue'

const { navigateToMock, fetchMock } = vi.hoisted(() => ({
  navigateToMock: vi.fn(),
  fetchMock: vi.fn()
}))

mockNuxtImport('navigateTo', () => navigateToMock)
mockNuxtImport('useRoute', () => () => ({ query: { returnTo: '/nutrition' } }))
vi.mock('@tolgee/vue', async (importOriginal) => {
  const { ref } = await import('vue')
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({
      t: ref((key: string, params?: { email?: string }) => `${key} ${params?.email ?? ''}`.trim())
    })
  }
})

const UButton = defineComponent({
  name: 'UButton',
  props: { label: { type: String, default: '' } },
  emits: ['click'],
  template: '<button type="button" @click="$emit(\'click\')">{{ label }}</button>'
})
const UAlert = defineComponent({
  name: 'UAlert',
  props: { description: { type: String, default: '' } },
  template: '<p>{{ description }}</p>'
})

const user = { id: 'app', name: 'App User', email: 'app@example.com' }

async function mountPage(pending: unknown) {
  fetchMock.mockImplementation(async (url: string) => {
    if (!url.endsWith('/pending')) return { url: 'https://app.example.com/nutrition' }
    if (!pending) throw new Error('404')
    return pending
  })
  const wrapper = await mountSuspended(HandoffPage, {
    global: { stubs: { UButton, UAlert, UIcon: true } }
  })
  await flushPromises()
  const click = async (label: string) => {
    await wrapper
      .findAll('button')
      .find((button) => button.text() === label)!
      .trigger('click')
    await flushPromises()
  }
  return { wrapper, click }
}

describe('app sign-in confirmation page (CW-980)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal('$fetch', fetchMock)
  })

  it('shows the account and signs in only after Continue', async () => {
    const { wrapper, click } = await mountPage({ user, replaces: null })
    expect(wrapper.text()).toContain('app@example.com')
    expect(wrapper.text()).not.toContain('handoff.replaces')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    await click('handoff.continue')
    expect(fetchMock).toHaveBeenLastCalledWith('/api/auth/app-web-handoff/confirm', {
      method: 'POST',
      body: { returnTo: '/nutrition', userId: 'app' }
    })
    expect(navigateToMock).toHaveBeenCalledWith(
      'https://app.example.com/nutrition',
      expect.objectContaining({ external: true })
    )
  })

  it('warns about the account it replaces and can be cancelled', async () => {
    const { wrapper, click } = await mountPage({
      user,
      replaces: { name: 'Web', email: 'web@example.com' }
    })
    expect(wrapper.text()).toContain('handoff.replaces web@example.com')

    await click('handoff.cancel')
    expect(fetchMock).toHaveBeenLastCalledWith('/api/auth/app-web-handoff/cancel', {
      method: 'POST'
    })
    expect(navigateToMock).toHaveBeenCalledWith('/dashboard', { replace: true })
  })

  it('explains an expired link', async () => {
    const { wrapper } = await mountPage(null)
    expect(wrapper.text()).toContain('handoff.expired')
  })
})
