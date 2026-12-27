// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import { ref } from 'vue'
import Catalog from '../../../../app/components/plans/PublicPlansCatalogPage.vue'

vi.mock('@tolgee/vue', async (original) => ({
  ...(await original<typeof import('@tolgee/vue')>()),
  useTranslate: () => ({ t: ref((key: string) => key) }),
  useTolgee: () => ref({ getLanguage: () => 'en' })
}))

it('requests only the final catalogue search and cancels pending text on clear', async () => {
  const search = vi.fn(async () => ({ plans: [] }))
  vi.stubGlobal('$fetch', search)
  const wrapper = await mountSuspended(Catalog, { shallow: true })
  const vm = wrapper.vm as any
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    search.mockClear()
    for (const letter of 'marathon') {
      vm.filters.q += letter
      await vi.advanceTimersByTimeAsync(60)
    }
    await vi.advanceTimersByTimeAsync(500)
    await flushPromises()
    expect(search).toHaveBeenCalledTimes(1)
    expect(search).toHaveBeenCalledWith(
      '/api/public/plans',
      expect.objectContaining({ query: expect.objectContaining({ q: 'marathon' }) })
    )

    vm.filters.q = 'marathon training'
    await vi.advanceTimersByTimeAsync(60)
    vm.filters.q = ''
    await vi.advanceTimersByTimeAsync(500)
    expect(vm.apiQuery.q).toBeUndefined()
    expect(search).toHaveBeenCalledTimes(2)
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

it('submits the current search immediately', async () => {
  const push = vi.spyOn(useRouter(), 'push').mockResolvedValue(undefined)
  vi.stubGlobal(
    '$fetch',
    vi.fn(async () => ({ plans: [] }))
  )
  const wrapper = await mountSuspended(Catalog, { shallow: true })
  try {
    const vm = wrapper.vm as any
    vm.filters.q = 'gravel'
    vm.applyFilters()
    expect(vm.apiQuery.q).toBe('gravel')
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ query: { q: 'gravel' } }))
  } finally {
    wrapper.unmount()
    push.mockRestore()
    vi.unstubAllGlobals()
  }
})
