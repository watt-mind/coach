// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import { useDataCredits } from '../../../../app/composables/useDataCredits'

it('shares the page attribution request with a credit mounted after the data arrives', async () => {
  const fetch = vi.fn().mockResolvedValue({ garmin: true, strava: true })
  vi.stubGlobal('$fetch', fetch)
  const show = ref(false)
  const Credit = defineComponent(() => {
    const { data } = useDataCredits()
    return () => h('p', data.value?.garmin ? 'Garmin' : '')
  })
  const Page = defineComponent(() => {
    const { data } = useDataCredits()
    return () => h('div', [data.value?.strava ? 'Strava' : '', show.value ? h(Credit) : null])
  })
  try {
    const wrapper = await mountSuspended(Page)
    await flushPromises()
    expect(wrapper.text()).toContain('Strava')
    show.value = true
    await flushPromises()
    expect(wrapper.text()).toContain('Garmin')
    expect(fetch.mock.calls.filter(([url]) => url === '/api/profile/data-credits')).toHaveLength(1)
    wrapper.unmount()
  } finally {
    vi.unstubAllGlobals()
  }
})
