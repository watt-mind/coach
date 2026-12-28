// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { expect, it, onTestFinished, vi } from 'vitest'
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
  const search = vi.fn(async () => ({ plans: [] }))
  vi.stubGlobal('$fetch', search)
  const wrapper = await mountSuspended(Catalog, { shallow: true })
  try {
    const vm = wrapper.vm as any
    search.mockClear()
    vm.filters.q = 'gravel'
    vm.applyFilters()
    expect(vm.apiQuery.q).toBe('gravel')
    await flushPromises()
    expect(search).toHaveBeenCalledWith(
      '/api/public/plans',
      expect.objectContaining({ query: expect.objectContaining({ q: 'gravel' }) })
    )
    expect(push).toHaveBeenCalledWith(expect.objectContaining({ query: { q: 'gravel' } }))
  } finally {
    wrapper.unmount()
    push.mockRestore()
    vi.unstubAllGlobals()
  }
})

async function mountSearch(query: Record<string, string>) {
  const queries: Record<string, unknown>[] = []
  vi.stubGlobal('$fetch', async (_url: string, options: { query: Record<string, unknown> }) => {
    queries.push({ ...options.query })
    return { plans: [] }
  })
  const wrapper = await mountSuspended(Catalog, { shallow: true, route: { query } })
  const push = vi.spyOn(useRouter(), 'push').mockResolvedValue(undefined)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    wrapper.unmount()
    push.mockRestore()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
  queries.length = 0
  return { wrapper, vm: wrapper.vm as any, queries }
}

it('uses pending text immediately when a different filter changes', async () => {
  const { vm, queries } = await mountSearch({ q: 'trail' })
  expect(vm.filters.q).toBe('trail')
  vm.filters.q = 'trail running'
  await vi.advanceTimersByTimeAsync(60)
  vm.filters.skillLevel = 'BEGINNER'
  await flushPromises()
  expect(queries).toEqual([{ q: 'trail running', skillLevel: 'BEGINNER', sort: 'featured' }])
  await vi.advanceTimersByTimeAsync(300)
  expect(queries).toHaveLength(1)
})

it('clears text, sport and level together in a single request', async () => {
  const { vm, queries } = await mountSearch({ q: 'trail', skillLevel: 'ADVANCED' })
  vm.handleSportChange('RUNNING')
  await flushPromises()
  expect(vm.filters).toMatchObject({ q: 'trail', sport: 'RUNNING', skillLevel: 'ADVANCED' })
  queries.length = 0
  vm.clearFilters()
  await flushPromises()
  await vi.advanceTimersByTimeAsync(300)
  expect(queries).toEqual([{ sort: 'featured' }])
})

it.each(['trail', ''])('shows loading only until the search returns to "%s"', async (q) => {
  const { wrapper, vm, queries } = await mountSearch({ skillLevel: 'BEGINNER', q })
  expect(vm.filters.q).toBe(q)
  expect(wrapper.text()).toContain('public_no_match_title')
  vm.filters.q = 'trails'
  await wrapper.vm.$nextTick()
  expect(wrapper.get('[aria-live="polite"]').text()).toBe('')
  expect(wrapper.text()).not.toContain('public_no_match_title')
  expect(wrapper.find('u-skeleton-stub').exists()).toBe(true)
  vm.filters.q = q
  await wrapper.vm.$nextTick()
  expect(wrapper.get('[aria-live="polite"]').text()).toBe('public_plan_count')
  expect(wrapper.text()).toContain('public_no_match_title')
  await vi.advanceTimersByTimeAsync(300)
  expect(queries).toHaveLength(0)
})

it('applies history changes immediately and cancels pending text', async () => {
  const { vm, queries } = await mountSearch({ q: 'trail' })
  vm.filters.q = 'draft'
  await vi.advanceTimersByTimeAsync(60)
  for (const q of ['road', 'trail']) {
    const navigation = useRouter().replace({ query: { q } })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1)
    await navigation
    await flushPromises()
    expect(vm.filters.q).toBe(q)
    expect(queries.at(-1)).toEqual({ q, sort: 'featured' })
  }
  await vi.advanceTimersByTimeAsync(300)
  expect(queries).toHaveLength(2)
})
