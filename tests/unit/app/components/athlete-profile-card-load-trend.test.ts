// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import AthleteProfileCard from '../../../../app/components/dashboard/AthleteProfileCard.vue'

vi.mock('@tolgee/vue', () => ({
  useTranslate: () => ({ t: computed(() => (key: string) => key) }),
  useTolgee: () => computed(() => ({ getLanguage: () => 'en' }))
}))

afterEach(() => vi.unstubAllGlobals())

it('asks for today and the seven days that the load trend compares it with', async () => {
  const fetch = vi.fn(async (_url: string, _options?: any): Promise<any> => null)
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(AthleteProfileCard, { shallow: true })
  await (wrapper.vm as any).fetchHistoryData()
  await flushPromises()

  const call = fetch.mock.calls.find(([url]) => url === '/api/performance/pmc')
  expect(call?.[1].query.days).toBe(8)
  wrapper.unmount()
})
