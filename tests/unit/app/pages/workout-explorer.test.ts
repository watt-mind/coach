// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'
import { useAnalyticsBus } from '../../../../app/composables/useAnalyticsBus'
import Explorer from '../../../../app/pages/analytics/workout-explorer.vue'
import Comparison from '../../../../app/pages/analytics/workout-comparison.vue'
import Browse from '../../../../app/pages/analytics/browse.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const translate = (key: string) => key
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('only requests segment statistics for a selection within a workout', async () => {
  const fetch = vi.fn(async (_url: string, _options?: any) => ({}))
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(Explorer, { shallow: true })
  const summaries = () =>
    fetch.mock.calls.filter(([url]) => url === '/api/analytics/workout-explorer/summary')
  expect(summaries()).toHaveLength(0)

  const vm = wrapper.vm as any
  vi.spyOn(vm.router, 'replace').mockResolvedValue(undefined)
  vm.selectedWorkoutId = 'ride'
  await flushPromises()
  expect(summaries()).toHaveLength(0)

  await useAnalyticsBus().triggerSelection({
    workoutId: 'ride',
    startX: 10,
    endX: 40,
    alignment: 'distance'
  })
  await flushPromises()
  expect(summaries()).toHaveLength(1)
  expect(summaries()[0]![1].body).toMatchObject({
    analysis: { workoutId: 'ride' },
    range: { start: 10, end: 40, alignment: 'distance' }
  })
  vm.activeRange = null
  await flushPromises()
  expect(summaries()).toHaveLength(1)
  wrapper.unmount()
})

it.each([
  ['chart library', Browse],
  ['workout explorer', Explorer],
  ['workout comparison', Comparison]
] as const)('opens the %s without loading dashboards for pinning', async (_, page) => {
  const fetch = vi.fn(async (_url: string) => [])
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountSuspended(page, { shallow: true })
  await flushPromises()
  expect(fetch.mock.calls.map(([url]) => url)).not.toContain('/api/analytics/dashboards')
  wrapper.unmount()
})
