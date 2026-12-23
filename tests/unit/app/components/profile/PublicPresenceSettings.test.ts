// @vitest-environment nuxt

import { flushPromises } from '@vue/test-utils'
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { describe, expect, it, vi } from 'vitest'
import { ref, shallowRef } from 'vue'
import {
  buildDefaultAthletePublicProfile,
  buildDefaultCoachPublicProfile
} from '../../../../../shared/public-presence'
import PublicPresenceSettings from '../../../../../app/components/profile/PublicPresenceSettings.vue'

vi.mock('@tolgee/vue', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslate: () => ({ t: ref((_key: string, fallback: string) => fallback) })
}))

mockNuxtImport('useFetch', () => async (url: string) => {
  const coach = buildDefaultCoachPublicProfile()
  const athlete = buildDefaultAthletePublicProfile()
  coach.settings.enabled = true
  return {
    data: shallowRef(
      url.endsWith('/athlete')
        ? { profile: athlete }
        : url.endsWith('/coach')
          ? { profile: coach }
          : {}
    ),
    refresh: vi.fn()
  }
})

describe('PublicPresenceSettings visibility notice', () => {
  it('says a switched-on page is offline and makes the profile Public only when asked', async () => {
    const fetch = vi.fn(async () => ({}))
    vi.stubGlobal('$fetch', Object.assign(fetch, { raw: vi.fn(async () => ({ _data: {} })) }))
    const wrapper = await mountSuspended(PublicPresenceSettings)

    // Only the coach page is switched on, so only its card carries the notice.
    expect(wrapper.text().split('This page is offline')).toHaveLength(2)
    expect(fetch).not.toHaveBeenCalled()

    const button = wrapper
      .findAll('button')
      .find((candidate) => candidate.text() === 'Set visibility to Public')!
    await button.trigger('click')
    await flushPromises()

    expect(fetch).toHaveBeenCalledExactlyOnceWith('/api/profile', {
      method: 'PATCH',
      body: { visibility: 'Public' }
    })
    expect(wrapper.text()).not.toContain('This page is offline')
    expect(wrapper.emitted('visibility-changed')).toEqual([['Public']])
  })
})
