// @vitest-environment nuxt
import { useRouter } from '#imports'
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
mockNuxtImport('useFormat', () => () => ({ timezone: ref('Asia/Tokyo') }))
const goalsAnswer = vi.hoisted(() => ({ data: null as any, error: null as any }))
mockNuxtImport('useFetch', () => () => ({
  data: goalsAnswer.data,
  error: goalsAnswer.error,
  refresh: vi.fn()
}))
const page = (route = '/') =>
  mountSuspended(Goals, {
    route,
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
  goalsAnswer.data = ref({ goals: [{ status: 'ACTIVE' }] })
  goalsAnswer.error = ref(null)
  vi.stubGlobal('$fetch', request)
})
it('shows the reason and sends one deletion per confirmation', async () => {
  const vm = (await page()).vm as any
  request.mockRejectedValue({ data: { statusMessage: 'Plan in progress' } })
  vm.deleteGoal('goal')
  await Promise.all([vm.confirmDelete(), vm.confirmDelete()])
  expect.soft(request).toHaveBeenCalledTimes(1)
  expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Plan in progress' }))
  expect(vm.showDeleteModal).toBe(true)
  expect(vm.goalToDelete).toBe('goal')
  request.mockResolvedValueOnce({})
  await vm.confirmDelete()
  expect(vm.showDeleteModal).toBe(false)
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
it('opens the edit form only once the goal is known (CW-1428)', async () => {
  goalsAnswer.data.value = undefined
  goalsAnswer.error.value = new Error('offline')
  const w = await page('/?edit=goal-1')
  expect(w.findComponent({ name: 'EventGoalWizard' }).exists()).toBe(false)
  expect(w.text()).toContain('error_page_failed_title')

  goalsAnswer.data.value = { goals: [{ id: 'goal-1', status: 'ACTIVE' }] }
  goalsAnswer.error.value = null
  await w.vm.$nextTick()
  expect(w.findComponent({ name: 'EventGoalWizard' }).props('goal')).toMatchObject({ id: 'goal-1' })
})
it('accepts a suggestion again under the same goal id (CW-1428)', async () => {
  const vm = (await page()).vm as any
  const suggestion = { type: 'CONSISTENCY', title: 'Routine' }
  request.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({})
  await vm.acceptSuggestion(suggestion, 0)
  await vm.acceptSuggestion(suggestion, 0)
  const [first, second] = request.mock.calls.map(([, options]) => options.body.id)
  expect(first).toEqual(expect.any(String))
  expect(second).toBe(first)
})

it('keeps the other suggestion with the same title', async () => {
  const vm = (await page()).vm as any
  request.mockResolvedValue({})
  const hours = { type: 'CONSISTENCY', title: 'Build consistency', metric: 'Hours' }
  const workouts = { ...hours, metric: 'Workouts' }
  vm.suggestions = { suggested_goals: [hours, workouts] }
  await vm.acceptSuggestion(hours, 0)
  expect(vm.visibleSuggestions).toEqual([{ suggestion: workouts, index: 1 }])

  await vm.acceptSuggestion(workouts, 1)
  const ids = request.mock.calls.map(([, options]) => options.body.id)
  expect(new Set(ids).size).toBe(2)
})
it('hands the numbers of a suggested event goal to the form', async () => {
  const vm = (await page()).vm as any
  const numbers = { metric: '5k_time_seconds', currentValue: 1500, targetValue: 1350 }
  await vm.acceptSuggestion({ type: 'EVENT', title: 'Fast 5k', ...numbers }, 0)
  expect(vm.suggestedEventGoal).toMatchObject(numbers)
  // The form opens through the address. A navigation that ends after the test finds no window.
  await vi.waitFor(() => expect(useRouter().currentRoute.value.query).toEqual({ new: 'true' }))
})

it('refreshes weekly progress when week 53 ends in the athlete’s timezone', async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
    shouldAdvanceTime: true
  })
  vi.setSystemTime(new Date('2027-01-03T14:59:30Z'))
  try {
    const goal = { status: 'ACTIVE', type: 'CONSISTENCY', metric: 'Workouts', currentValue: 4 }
    goalsAnswer.data.value = { goals: [goal] }
    const wrapper = await page()
    const vm = wrapper.vm as any
    vm.refresh.mockImplementation(() => {
      goalsAnswer.data.value = { goals: [{ ...goal, currentValue: 0 }] }
    })
    expect(vm.goals[0].currentValue).toBe(4)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(vm.goals[0].currentValue).toBe(0)
    wrapper.unmount()
  } finally {
    vi.useRealTimers()
  }
})
