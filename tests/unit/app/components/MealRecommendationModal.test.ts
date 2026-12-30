// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import MealRecommendationModal from '../../../../app/components/nutrition/MealRecommendationModal.vue'

// Templates call t(key); the script calls t.value(key).
vi.mock('@tolgee/vue', async (importOriginal) => {
  const en: Record<string, any> = (await import('~/i18n/en/nutrition.json')).default
  const translate = (key: string, params?: Record<string, unknown>) =>
    String(en[key] ?? key).replace(/\{(\w+)\}/g, (match, name) => String(params?.[name] ?? match))
  return {
    ...(await importOriginal<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) })
  }
})

const toastAddMock = vi.fn()

mockNuxtImport('useToast', () => () => ({ add: toastAddMock }))
const { completions, showQuotaPaywall } = vi.hoisted(() => ({
  completions: [] as Array<(run: any) => Promise<void>>,
  showQuotaPaywall: vi.fn()
}))
mockNuxtImport('useUserRunsState', () => () => ({
  onTaskCompleted: (_task: string, handler: (run: any) => Promise<void>) =>
    completions.push(handler),
  onTaskFailed: vi.fn()
}))
mockNuxtImport('useQuotaPaywall', () => () => ({ showQuotaPaywall }))

const BASE_PROPS = {
  date: '2026-07-31',
  targetCarbs: 80,
  windowType: 'PRE_WORKOUT'
}

// UModal only renders its named slots when instructed to; the real component's
// header/body/footer content lives in those slots. UButton is stubbed as a
// plain <button> so click handlers and :disabled/:loading still behave like a
// real button under test. NutritionMealOptionCard is stubbed with a clickable
// element that emits `select`, mirroring its real click-to-select behavior.
function stubs() {
  return {
    UModal: {
      template: '<div><slot name="header" /><slot name="body" /><slot name="footer" /></div>'
    },
    UButton: {
      props: ['loading', 'disabled', 'color', 'variant', 'icon', 'size'],
      template: '<button :disabled="disabled"><slot /></button>'
    },
    UIcon: { template: '<span />' },
    NutritionMealOptionCard: {
      props: ['option', 'selected'],
      emits: ['select'],
      template:
        '<button class="meal-option-card" @click="$emit(\'select\')">{{ option?.title }}</button>'
    }
  }
}

async function mountModal(props: Record<string, any> = {}) {
  const wrapper = await mountSuspended(MealRecommendationModal, {
    props: { open: false, ...BASE_PROPS, ...props },
    global: {
      renderStubDefaultSlot: true,
      stubs: stubs()
    }
  })
  await flushPromises()
  return wrapper
}

describe('MealRecommendationModal poll fallback (CW-80)', () => {
  let fetchMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    toastAddMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps polling run status past the first fallback check instead of giving up after one look', async () => {
    let runStatusCalls = 0
    fetchMock = vi.fn((url: string, options: any = {}) => {
      if (url === '/api/nutrition/recommendations/meal' && options?.method === 'POST') {
        return Promise.resolve({ runId: 'run-1' })
      }
      if (url === '/api/runs/run-1') {
        runStatusCalls += 1
        // LLM generation is still EXECUTING for the first couple of checks —
        // exactly the case where the old single-shot setTimeout gave up.
        if (runStatusCalls < 3) {
          return Promise.resolve({ id: 'run-1', status: 'EXECUTING' })
        }
        return Promise.resolve({
          id: 'run-1',
          status: 'COMPLETED',
          output: { recommendations: [{ id: 'opt-1', title: 'Bagel' }], source: 'catalog' }
        })
      }
      return Promise.reject(new Error(`Unhandled fetch in test: ${url}`))
    })
    vi.stubGlobal('$fetch', fetchMock)

    const wrapper = await mountModal()
    await wrapper.setProps({ open: true })
    await flushPromises()

    // First fallback poll fires ~3s after loading starts.
    await vi.advanceTimersByTimeAsync(3000)
    expect(runStatusCalls).toBe(1)

    // A single-shot fallback would stop here forever; it must poll again.
    await vi.advanceTimersByTimeAsync(3000)
    expect(runStatusCalls).toBe(2)

    // Third check reports COMPLETED and the modal should pick up the result.
    await vi.advanceTimersByTimeAsync(3000)
    expect(runStatusCalls).toBe(3)

    expect(wrapper.find('.meal-option-card').exists()).toBe(true)
    expect(wrapper.text()).toContain('Bagel')

    // Once complete, polling must stop — no further run-status calls.
    await vi.advanceTimersByTimeAsync(30000)
    expect(runStatusCalls).toBe(3)
  })

  it('shows a terminal error toast and stops polling if the run never completes', async () => {
    let runStatusCalls = 0
    fetchMock = vi.fn((url: string, options: any = {}) => {
      if (url === '/api/nutrition/recommendations/meal' && options?.method === 'POST') {
        return Promise.resolve({ runId: 'run-stuck' })
      }
      if (url === '/api/runs/run-stuck') {
        runStatusCalls += 1
        return Promise.resolve({ id: 'run-stuck', status: 'EXECUTING' })
      }
      return Promise.reject(new Error(`Unhandled fetch in test: ${url}`))
    })
    vi.stubGlobal('$fetch', fetchMock)

    const wrapper = await mountModal()
    await wrapper.setProps({ open: true })
    await flushPromises()

    // Drain the polling loop well past the max total wait window.
    await vi.advanceTimersByTimeAsync(95000)

    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
    const callsBeforeIdle = runStatusCalls
    expect(callsBeforeIdle).toBeGreaterThan(0)

    // Confirms polling actually stopped after the terminal timeout fired.
    await vi.advanceTimersByTimeAsync(30000)
    expect(runStatusCalls).toBe(callsBeforeIdle)
  })

  it('stops polling once the component unmounts', async () => {
    let runStatusCalls = 0
    fetchMock = vi.fn((url: string, options: any = {}) => {
      if (url === '/api/nutrition/recommendations/meal' && options?.method === 'POST') {
        return Promise.resolve({ runId: 'run-2' })
      }
      if (url === '/api/runs/run-2') {
        runStatusCalls += 1
        return Promise.resolve({ id: 'run-2', status: 'EXECUTING' })
      }
      return Promise.reject(new Error(`Unhandled fetch in test: ${url}`))
    })
    vi.stubGlobal('$fetch', fetchMock)

    const wrapper = await mountModal()
    await wrapper.setProps({ open: true })
    await flushPromises()

    wrapper.unmount()

    // If the timer weren't cleaned up on unmount, this would still tick and
    // call the run-status endpoint against an unmounted component.
    await vi.advanceTimersByTimeAsync(60000)
    expect(runStatusCalls).toBe(0)
  })
})

describe('MealRecommendationModal selection confirmation errors (CW-80)', () => {
  beforeEach(() => {
    toastAddMock.mockReset()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('shows an error toast when confirming the selected meal fails', async () => {
    const fetchMock = vi.fn((url: string, options: any = {}) => {
      if (url === '/api/nutrition/recommendations/meal' && options?.method === 'POST') {
        return Promise.resolve({ cached: true, recommendationId: 'rec-1' })
      }
      if (url === '/api/nutrition/recommendations/rec-1') {
        return Promise.resolve({
          recommendation: {
            resultJson: {
              recommendations: [{ id: 'opt-1', title: 'Bagel' }],
              source: 'catalog'
            }
          }
        })
      }
      if (url === '/api/nutrition/plan/meal' && options?.method === 'POST') {
        return Promise.reject(new Error('Failed to lock in meal'))
      }
      return Promise.reject(new Error(`Unhandled fetch in test: ${url}`))
    })
    vi.stubGlobal('$fetch', fetchMock)

    const wrapper = await mountModal()
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(wrapper.find('.meal-option-card').exists()).toBe(true)
    await wrapper.find('.meal-option-card').trigger('click')

    const applyButton = wrapper
      .findAll('button')
      .find((btn) => btn.text().includes('Apply to plan'))
    expect(applyButton).toBeTruthy()

    await applyButton!.trigger('click')
    await flushPromises()

    expect(toastAddMock).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
    // A failed confirmation must not be treated as success.
    expect(wrapper.emitted('updated')).toBeFalsy()
  })
})

describe('MealRecommendationModal stale and failed requests', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    completions.length = 0
    showQuotaPaywall.mockReset()
    toastAddMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  const done = (id: string, title: string) => ({
    id,
    status: 'COMPLETED',
    output: { recommendations: [{ id, title }] }
  })

  it('ignores the result of a window that was closed', async () => {
    let posts = 0
    vi.stubGlobal(
      '$fetch',
      vi.fn(() => (++posts === 1 ? Promise.resolve({ runId: 'run-a' }) : new Promise(() => {})))
    )
    const wrapper = await mountModal({ windowKey: 'A' })
    await wrapper.setProps({ open: true })
    await flushPromises()
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true, windowKey: 'B' })
    await flushPromises()

    for (const complete of completions) await complete(done('run-a', 'Recovery shake'))
    await flushPromises()

    expect(wrapper.text()).not.toContain('Recovery shake')
  })

  it('still polls when the run ID takes longer than the first poll delay', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) =>
        url === '/api/runs/run-slow'
          ? Promise.resolve(done('run-slow', 'Bagel'))
          : new Promise((resolve) => setTimeout(() => resolve({ runId: 'run-slow' }), 5000))
      )
    )
    const wrapper = await mountModal({ windowKey: 'slow' })
    await wrapper.setProps({ open: true })

    await vi.advanceTimersByTimeAsync(9000)

    expect(wrapper.text()).toContain('Bagel')
  })

  it('shows the quota window when the allowance is used up', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string) =>
        Promise.resolve(
          url === '/api/runs/run-q'
            ? {
                id: 'run-q',
                status: 'COMPLETED',
                output: { success: false, reason: 'QUOTA_EXCEEDED' }
              }
            : { runId: 'run-q' }
        )
      )
    )
    const wrapper = await mountModal({ windowKey: 'quota' })
    await wrapper.setProps({ open: true })

    await vi.advanceTimersByTimeAsync(3000)

    expect(showQuotaPaywall).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'meal_recommendation' })
    )
    expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false])
  })
})

describe('MealRecommendationModal saving', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    ['replaces the saved meal', 'meal-1', '/api/nutrition/plan/meals/meal-1', 'PATCH'],
    ['adds a meal to an empty window', null, '/api/nutrition/plan/meal', 'POST']
  ])('%s', async (_label, planMealId, url, method) => {
    const fetch = vi.fn(async (..._args: any[]) => ({}))
    vi.stubGlobal('$fetch', fetch)
    const wrapper = await mountModal({ planMealId })
    const vm = wrapper.vm as any
    vm.selectedOption = { title: 'Bagel' }
    await vm.confirmSelection()

    expect(fetch).toHaveBeenCalledWith(
      url,
      expect.objectContaining({
        method,
        body: expect.objectContaining({ meal: { title: 'Bagel' } })
      })
    )
  })
})

it('says for new meals which saved ones and which sessions the athlete saw', async () => {
  const fetch = vi.fn(async (..._args: any[]) => ({}))
  vi.stubGlobal('$fetch', fetch)
  const save = async (props: any) => {
    const vm = (await mountModal(props)).vm as any
    vm.selectedOption = { title: 'Eggs' }
    await vm.confirmSelection()
    return fetch.mock.calls.at(-1)![1].body
  }

  expect(await save({ plannedWorkoutIds: ['ride'] })).toMatchObject({
    plannedWorkoutIds: ['ride'],
    seenMeals: []
  })
  const oats = { id: 'meal-1', title: 'Oats', status: 'PLANNED' }
  const windowAssignments = [
    { windowType: 'DAILY_BASE', seenMeals: [oats] },
    { windowType: 'PRE_WORKOUT', seenMeals: [] }
  ]
  expect(await save({ windowAssignments })).toMatchObject({ seenMeals: [oats] })
  vi.unstubAllGlobals()
})

it('sends the meal the athlete saw, and shows the current one when it has changed', async () => {
  const fetch = vi.fn(async (..._args: any[]) => {
    throw Object.assign(new Error('changed'), { statusCode: 409 })
  })
  vi.stubGlobal('$fetch', fetch)
  const wrapper = await mountModal({
    planMealId: 'meal-1',
    planMealTitle: 'Oats',
    planMealStatus: 'PLANNED',
    planMealSavedAt: '2026-03-10T08:00:00.000Z'
  })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  vm.selectedOption = { title: 'Eggs' }
  await vm.confirmSelection()

  expect(fetch.mock.calls.at(-1)![1].body).toMatchObject({
    action: 'replace',
    mealTitle: 'Oats',
    mealStatus: 'PLANNED',
    mealSavedAt: '2026-03-10T08:00:00.000Z'
  })
  expect(wrapper.emitted('update:open')?.at(-1)).toEqual([false])
  expect(wrapper.emitted('updated')).toHaveLength(1)
  wrapper.unmount()
  vi.unstubAllGlobals()
})

it('stays open for another window when an earlier save ends', async () => {
  let saved: (value: unknown) => void = () => {}
  vi.stubGlobal(
    '$fetch',
    vi.fn((url: string) =>
      url === '/api/nutrition/plan/meal'
        ? new Promise((resolve) => (saved = resolve))
        : new Promise(() => {})
    )
  )
  const wrapper = await mountModal({ windowKey: 'A' })
  await wrapper.setProps({ open: true })
  const vm = wrapper.vm as any
  vm.selectedOption = { title: 'Bagel' }
  const saving = vm.confirmSelection()
  await wrapper.setProps({ open: false })
  await wrapper.setProps({ open: true, windowKey: 'B' })
  saved({})
  await saving

  expect(wrapper.emitted('update:open')).toBeUndefined()
  expect(wrapper.emitted('updated')).toHaveLength(1)
  wrapper.unmount()
  vi.unstubAllGlobals()
})

describe('MealRecommendationModal answers (CW-1420)', () => {
  type Answer = { options?: string[]; source?: string; output?: object; error?: boolean }
  let bodies: any[]
  let answers: Answer[]

  beforeEach(() => {
    bodies = []
    completions.length = 0
    toastAddMock.mockReset()
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (url: string, options: any = {}) => {
        const answer = answers[bodies.length - (options.method === 'POST' ? 0 : 1)]!
        if (options.method === 'POST') {
          bodies.push(options.body)
          if (answer.error) throw new Error('offline')
          return answer.output
            ? { runId: 'run-1' }
            : { cached: true, recommendationId: `rec-${bodies.length}` }
        }
        if (!url.startsWith('/api/nutrition/recommendations/')) throw new Error(url)
        return {
          recommendation: {
            resultJson: {
              recommendations: answer.options!.map((title) => ({ id: title, title })),
              source: answer.source ?? 'catalog'
            }
          }
        }
      })
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  async function open(...list: Answer[]) {
    answers = list
    const wrapper = await mountModal()
    await wrapper.setProps({ open: true })
    await flushPromises()
    const button = (label: string) =>
      wrapper.findAll('button').find((entry) => entry.text().includes(label))
    return {
      wrapper,
      button,
      click: async (label: string) => {
        await button(label)!.trigger('click')
        await flushPromises()
        // The answer of a run, delivered as the socket does
        const output = answers[bodies.length - 1]?.output
        if (output) {
          for (const done of completions) await done({ id: 'run-1', status: 'COMPLETED', output })
        }
        await flushPromises()
      }
    }
  }
  const canApply = (button: any) => button('Apply to plan').attributes('disabled') === undefined

  it('asks the server again when it is opened again', async () => {
    const { wrapper } = await open({ options: ['Peanut toast'] }, { options: ['Jam toast'] })
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(wrapper.text()).toContain('Jam toast')
    expect(wrapper.text()).not.toContain('Peanut toast')
  })

  it('does not keep a choice from replaced options', async () => {
    const { wrapper, button, click } = await open({ options: ['Bagel'] }, { options: ['Rice'] })
    await wrapper.find('.meal-option-card').trigger('click')
    expect(canApply(button)).toBe(true)

    await click('Ask')

    expect(bodies[1]).toMatchObject({ forceLlm: true })
    expect(wrapper.text()).toContain('Rice')
    expect(canApply(button)).toBe(false)
  })

  it.each([
    ['catalog', false],
    ['llm', true]
  ])('re-generates options from the %s without the stored answer', async (source, forceLlm) => {
    const { click } = await open({ options: ['Bagel'], source }, { options: ['Rice'] })
    await click('Re-generate')
    expect(bodies.map(({ refresh, forceLlm }) => ({ refresh, forceLlm }))).toEqual([
      { refresh: false, forceLlm: false },
      { refresh: true, forceLlm }
    ])
  })

  it.each([
    ['the request fails', { error: true }],
    ['the run fails', { output: { status: 'error', message: 'x' } }],
    ['nothing new fits', { output: { status: 'error', reason: 'NO_MATCH' } }]
  ])('keeps the earlier options when %s', async (_, answer) => {
    const { wrapper, click } = await open({ options: ['Bagel'] }, answer)
    await click('Re-generate')

    expect(wrapper.text()).toContain('Bagel')
    expect(toastAddMock).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Recommendation failed' })
    )
  })

  it('keeps the choice when the end of the run is reported a second time', async () => {
    const output = { recommendations: [{ id: 'Rice', title: 'Rice' }], source: 'llm' }
    const { wrapper, button, click } = await open({ options: ['Bagel'] }, { output })
    await click('Ask')
    await wrapper.find('.meal-option-card').trigger('click')

    for (const done of completions) await done({ id: 'run-1', status: 'COMPLETED', output })
    await flushPromises()

    expect(canApply(button)).toBe(true)
  })

  it('shows the effect on the day only when its figures are known', async () => {
    const { wrapper } = await open({ options: ['Bagel'] })
    expect(wrapper.text()).not.toContain('Daily impact')

    await wrapper.setProps({ dayTargetCarbs: 200, dayPlannedCarbs: 0 })
    expect(wrapper.text()).toContain('Daily impact')
  })

  it('offers a retry after a failure, which is not shown as no matches', async () => {
    const { wrapper, click } = await open({ error: true }, { options: ['Bagel'] })
    expect(wrapper.text()).toContain('Recommendation failed')
    expect(wrapper.text()).not.toContain('No catalog matches found')

    await click('Re-generate')
    expect(wrapper.text()).toContain('Bagel')
  })
})

describe('MealRecommendationModal while applying', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('takes no other selection', async () => {
    vi.stubGlobal(
      '$fetch',
      vi.fn((url: string, options: any = {}) => {
        if (url === '/api/nutrition/plan/meal') return new Promise(() => {})
        if (options.method === 'POST')
          return Promise.resolve({ cached: true, recommendationId: 'rec-1' })
        return Promise.resolve({
          recommendation: {
            resultJson: { recommendations: [{ id: 'o', title: 'Oats' }], source: 'catalog' }
          }
        })
      })
    )
    const wrapper = await mountModal()
    await wrapper.setProps({ open: true })
    await flushPromises()
    await wrapper.find('.meal-option-card').trigger('click')
    expect(wrapper.find('[inert]:not([inert="false"])').exists()).toBe(false)

    void (wrapper.vm as any).confirmSelection()
    await flushPromises()

    expect(wrapper.find('.meal-option-card').element.closest('[inert]')).not.toBeNull()
  })
})

describe('MealRecommendationModal without a match', () => {
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    { status: 'ready', recommendations: [], targetCarbs: 0 },
    { status: 'error', reason: 'NO_MATCH' }
  ])('starts no AI run when it is opened again (%j)', async (resultJson) => {
    const bodies: any[] = []
    vi.stubGlobal(
      '$fetch',
      vi.fn(async (_url: string, options: any = {}) => {
        if (options.method !== 'POST') return { recommendation: { resultJson } }
        bodies.push(options.body)
        return { cached: true, recommendationId: 'rec-1' }
      })
    )
    const wrapper = await mountModal()
    await wrapper.setProps({ open: true })
    await flushPromises()
    expect(wrapper.text()).toContain('No catalog matches found')
    expect(bodies).toEqual([expect.objectContaining({ forceLlm: false })])
  })
})
