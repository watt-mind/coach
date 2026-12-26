// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { ref } from 'vue'
import { it, expect, vi, beforeEach } from 'vitest'
import Goals from '../../../../app/pages/profile/goals.vue'
const { failed, toast, request } = vi.hoisted(() => ({
  failed: vi.fn(),
  toast: vi.fn(),
  request: vi.fn()
}))
vi.mock('@tolgee/vue', () => ({ useTranslate: () => ({ t: ref((key: string) => key) }) }))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({ onTaskFailed: failed, onTaskCompleted: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: toast }))
mockNuxtImport('useFetch', () => () => ({
  data: ref({ goals: [{ status: 'ACTIVE' }] }),
  refresh: vi.fn()
}))
const page = () =>
  mountSuspended(Goals, {
    shallow: true,
    global: {
      stubs: {
        UDashboardPanel: { template: '<div><slot name="body"/></div>' },
        UCard: { template: '<div><slot/></div>' }
      }
    }
  })
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('$fetch', request)
})
it('shows the reason and sends one deletion per confirmation', async () => {
  const vm = (await page()).vm as any
  request.mockRejectedValue({ data: { statusMessage: 'Plan in progress' } })
  vm.deleteGoal('goal')
  await Promise.all([vm.confirmDelete(), vm.confirmDelete()])
  expect.soft(request).toHaveBeenCalledTimes(1)
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Plan in progress' }))
})
it.each(['suggest', 'review'])(
  'ends %s when a run fails, times out or is canceled',
  async (kind) => {
    const wrapper = await page()
    const vm = wrapper.vm as any
    request.mockResolvedValue({})
    await (kind === 'suggest' ? vm.generateSuggestions() : vm.reviewGoals())
    const [, callback, options] = failed.mock.calls.find(([id]) => id === kind + '-goals')!
    expect
      .soft(options?.statuses)
      .toEqual(expect.arrayContaining(['FAILED', 'TIMED_OUT', 'CANCELED']))
    await callback({})
    expect(wrapper.text()).not.toContain(
      kind === 'suggest' ? 'page_suggestions_title' : 'page_review_title'
    )
    expect(kind === 'suggest' ? vm.suggestionsLoading : vm.reviewLoading).toBe(false)
    expect(kind === 'suggest' ? vm.showSuggestions : vm.showReview).toBe(false)
  }
)
it('shows the 429 message', async () => {
  const vm = (await page()).vm as any
  request.mockRejectedValue({ statusCode: 429, data: { message: 'Try tomorrow' } })
  await vm.generateSuggestions()
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Try tomorrow' }))
  expect(vm.showSuggestions).toBe(false)
})
it.each(['reasoningText', 'reasoning'])('renders %s without other adjustments', async (key) => {
  const w = await page()
  const vm = w.vm as any
  vm.showReview = true
  vm.review = { goal_reviews: [{ suggested_adjustments: { [key]: 'More recovery' } }] }
  await w.vm.$nextTick()
  expect(w.text()).toContain('More recovery')
})
