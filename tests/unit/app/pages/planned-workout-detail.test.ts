// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { nextTick, proxyRefs, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  answerStructureDiscard,
  discardQuestion,
  hasStructureDraft
} from '../../../../app/utils/structure-draft'
import PlannedWorkoutDetailPage from '../../../../app/pages/workouts/planned/[id]/index.vue'

vi.mock('@tolgee/vue', async () => {
  const en: Record<string, string> = (await import('../../../../app/i18n/en/planned-workout.json'))
    .default
  // Templates call t(key); the script calls t.value(key).
  const translate = (key: string) => en[key] ?? key
  return {
    useTranslate: () => ({ t: Object.assign(translate, { value: translate }) }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

// Reactive stand-in for the global Trigger.dev runs list. Each test seeds this
// before mounting so we can simulate the page mounting (e.g. after a reload)
// while a structure generation/adjustment run is already in flight.
const activeRuns = ref<any[]>([])
const completed: Record<string, (run: any) => Promise<void>> = {}
const failed: Record<string, { handler: (run: any) => void; statuses?: string[] }> = {}

mockNuxtImport('useRoute', () => () => ({ params: { id: 'workout-1' }, query: {} }))
const { addToast, refreshNeighbors } = vi.hoisted(() => ({
  addToast: vi.fn(),
  refreshNeighbors: vi.fn()
}))
mockNuxtImport('useToast', () => () => ({ add: addToast }))
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: (_date: unknown, formatStr?: string) => formatStr || '',
  getUserLocalDate: () => new Date('2026-07-31T00:00:00.000Z'),
  timezone: 'UTC'
}))
mockNuxtImport('usePlannedWorkoutNeighbors', () => () => ({
  previousWorkout: ref(null),
  nextWorkout: ref(null),
  neighborsPending: ref(false),
  refreshNeighbors
}))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  runs: activeRuns,
  onTaskCompleted: (task: string, handler: (run: any) => Promise<void>) => {
    completed[task] = handler
  },
  onTaskFailed: (task: string, handler: (run: any) => void, options?: any) => {
    failed[task] = { handler, statuses: options?.statuses }
  }
}))
mockNuxtImport('useUpgradeModal', () => () => ({
  isOpen: ref(false),
  options: ref({}),
  show: vi.fn(),
  close: vi.fn()
}))

const guards: Record<string, (to: any, from: any) => unknown> = {}
mockNuxtImport('onBeforeRouteLeave', () => (guard: any) => {
  guards.leave = guard
})
mockNuxtImport('onBeforeRouteUpdate', () => (guard: any) => {
  guards.update = guard
})

const WORKOUT_ID = 'workout-1'

function buildWorkoutResponse(overrides: Record<string, any> = {}) {
  return {
    workout: {
      id: WORKOUT_ID,
      title: 'Sweet Spot Intervals',
      type: 'Ride',
      date: '2026-07-31',
      durationSec: 3600,
      workIntensity: 0.75,
      structuredWorkout: null,
      trainingWeek: null,
      syncConflict: false,
      ...overrides.workout
    },
    userFtp: 250,
    llmUsageId: null,
    initialFeedback: null,
    initialFeedbackText: null,
    sportSettings: {},
    settingsStaleness: null,
    structureGenerationInFlight: false,
    hasRenderableStructure: true,
    ...overrides
  }
}

// The page's meaningful content (badges, buttons) lives inside the `#body`
// slot of `UDashboardPanel` / `UDashboardNavbar`. Plain `shallow: true`
// stubbing replaces those components (and their slot content) entirely, so
// we give them slot-preserving stubs while still shallow-stubbing everything
// else (Nuxt UI primitives, nested workout view components, modals, ...).
async function mountPage(renderForm = false) {
  const wrapper = await mountSuspended(PlannedWorkoutDetailPage, {
    shallow: true,
    global: {
      // Shallow-stubbed components render nothing at all by default; this
      // makes them render their *default* slot, which is needed so
      // UButton/UBadge labels ("Build structure", "Structure generation
      // running", ...) still show up in the rendered text.
      renderStubDefaultSlot: true,
      stubs: {
        // These two gate ALL of the page's #body content behind *named*
        // slots, which renderStubDefaultSlot does not cover, so they need
        // explicit slot-preserving templates.
        ...(renderForm && {
          UModal: { template: '<div><slot name="body" /></div>' },
          UInput: { template: '<input />' },
          UiSaveModal: false
        }),
        UDashboardPanel: {
          template: '<div><slot name="header" /><slot name="body" /><slot /></div>'
        },
        UDashboardNavbar: {
          template:
            '<div><slot name="title" /><slot name="leading" /><slot name="right" /><slot /></div>'
        }
      }
    }
  })

  await flushPromises()
  await nextTick()
  await nextTick()

  return wrapper
}

describe('Planned workout detail generation state restoration (CW-5)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    setActivePinia(createPinia())
    activeRuns.value = []
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (url === `/api/workouts/planned/${WORKOUT_ID}`) {
        return buildWorkoutResponse()
      }
      // Everything else (integrations status, neighbors, nutrition, ...) is
      // wrapped in try/catch on the page, so a rejection is a safe "no data".
      throw new Error(`Unhandled fetch in test: ${url}`)
    })
    // @sidebase/nuxt-auth calls `$fetch.raw` during app init to load the session;
    // give the stub a harmless implementation so that unrelated plugin doesn't
    // pollute this page-level test with unrelated console noise.
    ;(fetchMock as any).raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it.each([
    ['openTimeModal', 'submitTime', 'showTimeModal', 'date'],
    ['openTssModal', 'submitTss', 'showTssModal', 'number']
  ] as const)(
    'protects the submitted fields until %s can be retried',
    async (open, submit, visible, type) => {
      const wrapper = await mountPage(true)
      const page = wrapper.vm as any
      page[open]()
      await nextTick()
      const input = () => wrapper.get(`input[type="${type}"]`).element as HTMLInputElement
      const locked = () => input().disabled || !!input().closest('fieldset:disabled, [inert]')
      expect(locked()).toBe(false)
      const request = Promise.withResolvers<never>()
      fetchMock.mockReturnValueOnce(request.promise)
      const saving = page[submit]()
      await nextTick()
      expect(locked()).toBe(true)
      request.reject(new Error('offline'))
      await saving
      await nextTick()
      expect(page[visible]).toBe(true)
      expect(locked()).toBe(false)
    }
  )

  it('locks the submitted message context until a failed request can be retried', async () => {
    const wrapper = await mountPage(true)
    const page = wrapper.vm as any
    page.openMessageModal()
    await nextTick()
    const request = Promise.withResolvers<never>()
    fetchMock.mockReturnValueOnce(request.promise)
    const sending = page.submitMessages()
    await nextTick()
    const locked = () => !!wrapper.get('u-textarea-stub').element.closest('[inert]')
    expect(locked()).toBe(true)
    request.reject(new Error('offline'))
    await sending
    await nextTick()
    expect(locked()).toBe(false)
  })

  it('opens the messages dialog unlocked while an earlier job still writes them', async () => {
    const wrapper = await mountPage(true)
    const page = wrapper.vm as any
    page.openMessageModal()
    fetchMock.mockResolvedValueOnce({ success: true })
    await page.submitMessages()
    expect(page.showMessageModal).toBe(false)
    expect(page.generatingMessages).toBe(true)
    page.openMessageModal()
    await nextTick()
    expect(wrapper.get('u-textarea-stub').element.closest('[inert]')).toBeNull()
  })

  it('reuses the library creation id after a lost response', async () => {
    const vm = (await mountPage()).vm as any
    fetchMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({})
    await vm.saveToLibrary()
    await vm.saveToLibrary()
    const ids = fetchMock.mock.calls
      .filter(([url]) => url === '/api/library/workouts/save')
      .map(([, options]) => options.body.creationId)
    expect(ids).toEqual([expect.any(String), ids[0]])
  })

  it('saves to the library once while the request runs', async () => {
    const answered = fetchMock.getMockImplementation()!
    fetchMock.mockImplementation(async (url: string) =>
      url === '/api/library/workouts/save' ? {} : answered(url)
    )
    const vm = (await mountPage()).vm as any

    await Promise.all([vm.saveToLibrary(), vm.saveToLibrary()])

    const saves = fetchMock.mock.calls.filter(([url]) => url === '/api/library/workouts/save')
    expect(saves).toHaveLength(1)
  })

  it('asks before unsaved step edits are left for another page or workout', async () => {
    const wrapper = await mountPage()
    const at = (id: string) => ({ params: { id } })
    hasStructureDraft.value = true
    try {
      expect(guards.update!(at('a'), at('a'))).toBe(true)
      for (const leave of [guards.leave!, guards.update!]) {
        const left = leave(at('b'), at('a'))
        expect(discardQuestion.value).not.toBeNull()
        answerStructureDiscard(false)
        expect(await left).toBe(false)
      }
    } finally {
      hasStructureDraft.value = false
      wrapper.unmount()
    }
  })

  it('restores the generating banner after mount when a structure generation run is already active', async () => {
    activeRuns.value = [
      {
        id: 'run-1',
        taskIdentifier: 'generate-structured-workout',
        status: 'EXECUTING',
        startedAt: new Date().toISOString(),
        tags: [`planned-workout:${WORKOUT_ID}`]
      }
    ]

    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Structure generation running')
    expect(wrapper.text()).toContain('Generating...')
    expect(wrapper.text()).not.toContain('Build structure')
  })

  it('restores the adjusting state (not generating) when the active run is an adjustment', async () => {
    activeRuns.value = [
      {
        id: 'run-2',
        taskIdentifier: 'adjust-structured-workout',
        status: 'EXECUTING',
        startedAt: new Date().toISOString(),
        tags: [`planned-workout:${WORKOUT_ID}`]
      }
    ]

    const wrapper = await mountPage()

    expect(wrapper.text()).toContain('Structure update running')
  })

  it('does not show the generating banner when there is no active run for this workout', async () => {
    const wrapper = await mountPage()

    expect(wrapper.text()).not.toContain('Structure generation running')
    expect(wrapper.text()).toContain('Build structure')
  })

  it('ignores active runs tagged for a different workout', async () => {
    activeRuns.value = [
      {
        id: 'run-3',
        taskIdentifier: 'generate-structured-workout',
        status: 'EXECUTING',
        startedAt: new Date().toISOString(),
        tags: ['planned-workout:some-other-workout']
      }
    ]

    const wrapper = await mountPage()

    expect(wrapper.text()).not.toContain('Structure generation running')
    expect(wrapper.text()).toContain('Build structure')
  })

  it('ejects a workout from its plan through the unlink route', async () => {
    const wrapper = await mountPage()
    fetchMock.mockClear()
    fetchMock.mockResolvedValue({ success: true })

    await (wrapper as any).setupState.ejectWorkout()

    expect(fetchMock).toHaveBeenCalledWith(`/api/workouts/planned/${WORKOUT_ID}/unlink`, {
      method: 'POST'
    })
  })

  it('drops a background answer that is older than the shown one', async () => {
    const wrapper = await mountPage()
    const page = proxyRefs((wrapper as any).setupState) as any
    let answerSlow!: (value: unknown) => void
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answerSlow = resolve)))
    const slow = page.fetchWorkout({ silent: true })
    fetchMock.mockImplementationOnce(async () =>
      buildWorkoutResponse({ workout: { title: 'New' } })
    )
    await page.fetchWorkout({ silent: true })

    answerSlow(buildWorkoutResponse({ workout: { title: 'Old' } }))
    await slow

    expect(page.workout.title).toBe('New')
  })

  it('finishes a full load that a background load has overtaken', async () => {
    const wrapper = await mountPage()
    const page = proxyRefs((wrapper as any).setupState) as any
    page.activeStepsTab = 'edit'
    let answerSlow!: (value: unknown) => void
    fetchMock.mockImplementation(async (url: string) => {
      if (url !== `/api/workouts/planned/${WORKOUT_ID}`) return null
      return new Promise((resolve) => (answerSlow = resolve))
    })
    const slow = page.fetchWorkout()
    const answerFull = answerSlow
    const background = page.fetchWorkout({ silent: true })
    answerSlow(buildWorkoutResponse({ workout: { id: WORKOUT_ID, title: 'New' } }))
    await background
    answerFull(buildWorkoutResponse({ workout: { id: WORKOUT_ID, title: 'Old' } }))
    await slow

    expect(page.workout.title).toBe('New')
    expect(page.editedWorkout.title).toBe('New')
    // The full load cleared the nutrition of the day, so it has to bring it back.
    expect(fetchMock.mock.calls.some(([url]) => String(url).startsWith('/api/nutrition/'))).toBe(
      true
    )
  })

  it('shows that a workout deleted elsewhere is gone, and keeps it on other errors', async () => {
    const wrapper = await mountPage()
    const page = proxyRefs((wrapper as any).setupState) as any
    vi.spyOn(console, 'error').mockImplementation(() => {})

    fetchMock.mockRejectedValueOnce(Object.assign(new Error('down'), { statusCode: 502 }))
    await page.refreshChangedWorkout()
    expect(page.workout).not.toBeNull()

    fetchMock.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 404 }))
    await page.refreshChangedWorkout()
    expect(page.workout).toBeNull()
    expect(page.loadError.statusCode).toBe(404)
  })

  it('does not bring a deleted workout back with an earlier answer (CW-1501)', async () => {
    const wrapper = await mountPage()
    const page = proxyRefs((wrapper as any).setupState) as any
    vi.spyOn(console, 'error').mockImplementation(() => {})
    let answerEarlier!: (value: unknown) => void

    fetchMock.mockImplementationOnce(() => new Promise((resolve) => (answerEarlier = resolve)))
    const earlier = page.refreshChangedWorkout()
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('gone'), { statusCode: 404 }))
    await page.refreshChangedWorkout()
    answerEarlier(buildWorkoutResponse())
    await earlier

    expect(page.workout).toBeNull()
    expect(page.loadError.statusCode).toBe(404)
  })

  it('announces nothing for a run whose result is no longer stored (CW-1501)', async () => {
    await mountPage()
    addToast.mockClear()

    await completed['generate-workout-messages']!({
      tags: [`planned-workout:${WORKOUT_ID}`],
      output: null,
      resultUnknown: true
    })

    expect(addToast).not.toHaveBeenCalled()
  })

  it('shows no fueling of another session where the endpoint has none', async () => {
    const wrapper = await mountPage()
    const page = proxyRefs((wrapper as any).setupState) as any
    page.dayNutrition = { fuelingPlan: { windows: [{ plannedWorkoutIds: ['ride'] }] } }

    // Not answered: only windows of this session
    page.workoutFuelingPlan = undefined
    expect(page.fuelingPlan).toBeNull()
    page.workoutFuelingPlan = null
    page.dayNutrition = { fuelingPlan: { windows: [{ plannedWorkoutIds: [WORKOUT_ID] }] } }
    expect(page.fuelingPlan).toBeNull()
  })

  it('loads the fueling again after a schedule change (CW-1410)', async () => {
    const wrapper = await mountPage()
    const page = proxyRefs((wrapper as any).setupState) as any
    const old = { windows: [{ id: 'old' }] }
    page.workoutFuelingPlan = old
    page.dayNutrition = { fuelingPlan: old }
    const answers: Array<(value: unknown) => void> = []
    fetchMock.mockImplementation((url: string, options?: any) => {
      if (options?.method === 'PATCH') {
        return Promise.resolve({ workout: { date: '2026-08-01', startTime: '09:00' } })
      }
      if (url.endsWith('/fueling')) return new Promise((resolve) => answers.push(resolve))
      return Promise.resolve(null)
    })

    await page.submitTime()
    expect(page.fuelingPlan).toBeNull()
    await page.submitTime()

    answers[1]!({ fuelingPlan: { windows: [{ id: 'new' }] } })
    await flushPromises()
    answers[0]!({ fuelingPlan: old })
    await flushPromises()
    expect(page.fuelingPlan.windows).toEqual([{ id: 'new' }])
  })

  it('loads the fueling again after a change made elsewhere', async () => {
    const wrapper = await mountPage()
    const page = proxyRefs((wrapper as any).setupState) as any
    page.workoutFuelingPlan = { windows: [{ id: 'old' }] }
    let fueling: () => unknown = () => ({ fuelingPlan: { windows: [{ id: 'new' }] } })
    fetchMock.mockImplementation(async (url: string) => {
      if (url.endsWith('/fueling')) return fueling()
      if (url === `/api/workouts/planned/${WORKOUT_ID}`) {
        const response = buildWorkoutResponse()
        response.workout.durationSec = 7200
        return response
      }
      return null
    })

    const loads = () => fetchMock.mock.calls.filter(([url]) => url.endsWith('/fueling')).length
    fetchMock.mockClear()
    vi.useFakeTimers()
    try {
      // An import saves one session after the other
      for (let change = 0; change < 4; change++) {
        await page.refreshChangedWorkout()
        await vi.advanceTimersByTimeAsync(1000)
      }
      await vi.advanceTimersByTimeAsync(2000)
      expect(loads()).toBe(1)
      expect(page.fuelingPlan.windows).toEqual([{ id: 'new' }])

      fueling = () => {
        throw new Error('down')
      }
      await page.refreshChangedWorkout()
      await vi.advanceTimersByTimeAsync(2000)
      expect(loads()).toBe(2)
      expect(page.fuelingPlan.windows).toEqual([{ id: 'new' }])
    } finally {
      vi.useRealTimers()
    }
  })

  describe('saving a structure', () => {
    const structured = (structureRevision: number, name = 'Loaded') =>
      buildWorkoutResponse({
        workout: {
          id: WORKOUT_ID,
          type: 'Ride',
          structureRevision,
          structuredWorkout: { steps: [{ name }] }
        }
      })
    const url = `/api/workouts/planned/${WORKOUT_ID}`
    const respond = (routes: Record<string, () => unknown>) =>
      fetchMock.mockImplementation(async (path: string) => {
        if (routes[path]) return routes[path]()
        throw new Error(`Unhandled fetch in test: ${path}`)
      })
    const conflict = () => {
      throw Object.assign(new Error('409'), { data: { data: { code: 'structure_changed' } } })
    }
    const patches = () => fetchMock.mock.calls.filter(([path]) => path === `${url}/structure`)

    const mountState = async () => proxyRefs(((await mountPage()) as any).setupState) as any

    it('locks the step editor while it saves, so that no later edit is lost', async () => {
      let finish!: (value: unknown) => void
      respond({
        [url]: () => structured(4),
        [`${url}/structure`]: () => new Promise((resolve) => (finish = resolve))
      })
      const wrapper = await mountPage()
      const page = proxyRefs((wrapper as any).setupState) as any
      expect(wrapper.find('[inert]:not([inert="false"])').exists()).toBe(false)

      const saving = page.handleSaveStructure([{ name: 'Edited' }])
      await nextTick()
      expect(wrapper.find('[inert]:not([inert="false"])').exists()).toBe(true)

      finish({ success: true })
      await saving
      await flushPromises()
      expect(wrapper.find('[inert]:not([inert="false"])').exists()).toBe(false)
    })

    it('opens the exercise editor, not the interval text, for strength (CW-1337)', async () => {
      const strength = structured(4)
      strength.workout.type = 'Gym'
      respond({ [url]: () => strength })
      const page = await mountState()
      const items = Object.values(page).find(
        (value: any) =>
          Array.isArray(value?.[0]) &&
          value[0].some((i: any) => i?.label === 'Edit structure' || i?.label === 'Edit Structure')
      ) as any

      items[0].find((i: any) => /^edit structure$/i.test(i.label)).onSelect()

      expect(page.activeStepsTab).toBe('edit')
      expect(page.showStructureModal).toBe(false)
    })

    it('closes the text editor when the current structure cannot be loaded', async () => {
      respond({ [url]: () => structured(4) })
      const page = await mountState()

      const loading = page.editStructure()
      expect(page.showStructureModal).toBe(true)
      expect(page.isLoadingStructureText).toBe(true)
      await loading
      expect(page.showStructureModal).toBe(false)
    })

    it('keeps the typed text when the workout was changed elsewhere', async () => {
      respond({
        [url]: () => structured(4),
        [`${url}/intervals-preview`]: () => ({
          intervalsDescription: '- 10m 60%',
          structureRevision: 5
        }),
        [`${url}/structure`]: conflict
      })
      const page = await mountState()
      await page.editStructure()
      page.structureText = '- 20m 60%'
      await page.saveStructure()

      expect(patches()[0]![1].body).toEqual({
        text: '- 20m 60%',
        openedText: '- 10m 60%',
        structureRevision: 5
      })
      expect(page.showStructureChangedModal).toBe(true)
      expect(page.showStructureModal).toBe(true)
      expect(page.structureText).toBe('- 20m 60%')

      await page.reloadChangedStructure()
      expect(page.structureText).toBe('- 10m 60%')
    })

    it('sends a double click on save only once', async () => {
      respond({ [url]: () => structured(4), [`${url}/structure`]: () => ({}) })
      const page = await mountState()
      page.activeStepsTab = 'edit'

      await Promise.all([page.handleSaveStructure([]), page.handleSaveStructure([])])

      expect(patches()).toHaveLength(1)
      expect(page.isSavingStructure).toBe(false)
      await page.handleSaveStructure([])
      expect(patches()).toHaveLength(2)
    })

    it('keeps open edits when messages are ready or the fueling strategy changes', async () => {
      let revision = 4
      respond({
        [url]: () => structured(revision, `Revision ${revision}`),
        [`/api/planned-workouts/${WORKOUT_ID}`]: () => ({})
      })
      const page = await mountState()
      page.activeStepsTab = 'edit'
      page.generatingMessages = true
      fetchMock.mockClear()

      await completed['generate-workout-messages']!({ tags: ['planned-workout:other'] })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(page.generatingMessages).toBe(true)

      revision = 5
      await completed['generate-workout-messages']!({ tags: [`planned-workout:${WORKOUT_ID}`] })
      expect(page.generatingMessages).toBe(false)
      expect(page.workout.structureRevision).toBe(5)
      expect(page.editedWorkout.structureRevision).toBe(4)

      await page.updateFuelingStrategy('HIGH_CARB')
      expect(page.editedWorkout.structureRevision).toBe(4)
    })

    it('keeps the shown workout when a background refresh fails', async () => {
      respond({ [url]: () => structured(4) })
      const page = await mountState()
      respond({})

      await page.fetchWorkout({ silent: true })
      expect(page.workout.id).toBe(WORKOUT_ID)
      expect(page.loadError).toBeNull()

      await page.fetchWorkout()
      expect(page.workout).toBeNull()
      expect(page.loadError).not.toBeNull()
    })

    it('saves step edits against the revision they started from', async () => {
      let revision = 4
      respond({
        [url]: () => structured(revision, `Revision ${revision}`),
        [`${url}/structure`]: conflict
      })
      const page = await mountState()
      page.activeStepsTab = 'edit'

      // A background refresh brings a newer workout.
      revision = 5
      await page.fetchWorkout({ silent: true })
      expect(page.editedWorkout.structuredWorkout.steps[0].name).toBe('Revision 4')
      await page.handleSaveStructure([{ name: 'Mine' }])

      expect(patches()[0]![1].body).toEqual({ steps: [{ name: 'Mine' }], structureRevision: 4 })
      expect(page.activeStepsTab).toBe('edit')
      expect(page.showStructureChangedModal).toBe(true)

      await page.reloadChangedStructure()
      expect(page.editedWorkout.structureRevision).toBe(5)
    })

    it('clears the main loading state before slow nutrition and fueling requests settle', async () => {
      let resolveFueling!: (value: unknown) => void
      const fuelingPending = new Promise((resolve) => {
        resolveFueling = resolve
      })

      respond({
        [url]: () => structured(1),
        '/api/profile/nutrition': () => fuelingPending,
        [`${url}/fueling`]: () => fuelingPending,
        '/api/nutrition/yyyy-MM-dd': () => fuelingPending
      })

      const page = await mountState()

      expect(page.loading).toBe(false)
      expect(page.workout?.id).toBe(WORKOUT_ID)

      resolveFueling({ settings: { carbTarget: 60 }, fuelingPlan: { windows: [] } })
      await flushPromises()
    })
  })

  describe('what the page says about the workout (CW-1414)', () => {
    const url = `/api/workouts/planned/${WORKOUT_ID}`
    const run = (output: any) => ({ id: 'run', tags: [`planned-workout:${WORKOUT_ID}`], output })
    let workout: any
    let isInFlight: boolean
    let requests: Record<string, (options?: any) => unknown>

    beforeEach(() => {
      addToast.mockClear()
      refreshNeighbors.mockClear()
      isInFlight = false
      workout = {
        structureRevision: 4,
        remoteStructureHash: 'remote-1',
        structuredWorkout: { steps: [{ name: 'Old', durationSeconds: 600 }] }
      }
      requests = {}
      fetchMock.mockImplementation(async (path: string, options?: any) => {
        if (requests[path]) return requests[path](options)
        if (path === url) {
          return {
            ...buildWorkoutResponse({ structureGenerationInFlight: isInFlight }),
            workout: { ...buildWorkoutResponse().workout, ...workout }
          }
        }
        throw new Error(`Unhandled fetch in test: ${path}`)
      })
    })
    const open = async () => {
      const wrapper = await mountPage()
      return { wrapper, page: proxyRefs((wrapper as any).setupState) as any }
    }
    const labels = (page: any) => page.secondaryMenuItems.flat().map((item: any) => item.label)

    it('brings the adjust dialog back with what was typed', async () => {
      const { page } = await open()
      page.openAdjustModal()
      page.adjustForm.feedback = 'Shorter please'
      page.sportSettings = { targetPolicy: { primaryMetric: 'power' } }
      await page.submitAdjustment()
      expect([page.showAdjustModal, page.showGenerationWarningModal]).toEqual([false, true])

      page.leaveGenerationWarning()
      expect([page.showAdjustModal, page.showGenerationWarningModal]).toEqual([true, false])
      expect(page.adjustForm.feedback).toBe('Shorter please')

      // The server refuses it after the warning was confirmed.
      await page.submitAdjustment()
      await page.confirmStructureAction()
      expect(page.showAdjustModal).toBe(true)
      expect(page.adjustForm.feedback).toBe('Shorter please')
    })

    it('resolves the conflict it shows, and reloads one that changed', async () => {
      const bodies: any[] = []
      requests[`${url}/conflict`] = ({ body }) => {
        bodies.push(body)
        workout.structureRevision = 5
        throw Object.assign(new Error('409'), { data: { data: { code: 'structure_changed' } } })
      }
      const { page } = await open()
      await Promise.all([
        page.resolveStructureConflict('keep_local'),
        page.resolveStructureConflict('accept_remote')
      ])

      expect(bodies).toEqual([
        { resolution: 'keep_local', structureRevision: 4, remoteStructureHash: 'remote-1' }
      ])
      expect(page.workout.structureRevision).toBe(5)
      expect(addToast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ description: expect.stringContaining('has changed since') })
      )
      expect(page.resolvingConflict).toBe(false)
    })

    it('shows steps completed while hidden even past the polling timeout', async () => {
      isInFlight = true
      vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
      const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
      try {
        const { page } = await open()
        page.adjusting = true
        hidden.mockReturnValue(true)
        document.dispatchEvent(new Event('visibilitychange'))
        fetchMock.mockClear()
        await vi.advanceTimersByTimeAsync(183_000)
        expect(fetchMock.mock.calls.filter(([path]) => path === url)).toHaveLength(0)

        isInFlight = false
        workout.structuredWorkout = { steps: [{ name: 'New' }] }
        hidden.mockReturnValue(false)
        document.dispatchEvent(new Event('visibilitychange'))
        await flushPromises()
        expect(page.workout.structuredWorkout.steps[0].name).toBe('New')
        expect(page.adjusting).toBe(false)
        fetchMock.mockClear()
        await vi.advanceTimersByTimeAsync(6000)
        expect(fetchMock.mock.calls.filter(([path]) => path === url)).toHaveLength(0)
      } finally {
        hidden.mockRestore()
        vi.useRealTimers()
      }
    })

    it('waits for new steps although the old ones are there', async () => {
      isInFlight = true
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] })
      try {
        const { page } = await open()
        page.adjusting = true
        page.startStructurePolling()
        await vi.advanceTimersByTimeAsync(20_000)
        expect(page.adjusting).toBe(true)

        isInFlight = false
        workout.structuredWorkout = { steps: [{ name: 'New' }] }
        await vi.advanceTimersByTimeAsync(20_000)
        expect(page.adjusting).toBe(false)
        expect(page.workout.structuredWorkout.steps[0].name).toBe('New')
      } finally {
        vi.useRealTimers()
      }
    })

    it.each([
      [{ success: true }, 'success'],
      [{ success: false, stale: true }, 'info'],
      [{ success: false, reason: 'FREE_TIER_LIMIT' }, 'warning'],
      [{ success: false }, 'error']
    ])('reports an adjustment that ended with %o', async (output, color) => {
      await open()
      await completed['adjust-structured-workout']!({
        ...run(output),
        taskIdentifier: 'adjust-structured-workout'
      })
      expect(addToast).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ color }))
    })

    it('explains the free plan limit in the language of the athlete', async () => {
      await open()
      await completed['adjust-structured-workout']!({
        ...run({ success: false, reason: 'FREE_TIER_LIMIT', message: 'English worker text' }),
        taskIdentifier: 'adjust-structured-workout'
      })
      expect(addToast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ description: expect.stringContaining('4 weeks') })
      )
    })

    it('ends the wait for messages that failed', async () => {
      const { page } = await open()
      page.generatingMessages = true
      const { handler, statuses } = failed['generate-workout-messages']!
      handler(run(null))
      expect(statuses).toContain('TIMED_OUT')
      expect(page.generatingMessages).toBe(false)

      await completed['generate-workout-messages']!(run({ success: false }))
      expect(addToast.mock.calls.map(([toast]) => toast.color)).toEqual(['error', 'error'])
    })

    it('says that Intervals.icu still has to get the new steps', async () => {
      requests[`${url}/structure`] = () => ({ success: true, syncStatus: 'pending' })
      const { page } = await open()
      await page.handleSaveStructure([])
      expect(addToast).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ color: 'warning' })
      )
    })

    it('loads the workout and its neighbours again after a move', async () => {
      requests[`/api/planned-workouts/${WORKOUT_ID}`] = () => ({ workout: { date: '2026-08-01' } })
      const { page } = await open()
      workout.trainingWeekId = 'next-week'
      await page.submitTime()
      expect(page.workout.trainingWeekId).toBe('next-week')
      expect(refreshNeighbors).toHaveBeenCalled()
    })

    it('offers no files or watch for a list of exercises', async () => {
      requests['/api/integrations/status'] = () => ({ integrations: [{ provider: 'garmin' }] })
      const { page } = await open()
      expect([page.garminOffered, page.canExport('fit')]).toEqual([true, true])

      page.workout.structuredWorkout = { exercises: [{ name: 'Squat', sets: 3, reps: '5' }] }
      expect([page.garminOffered, page.canExport('fit'), page.canExport('zwo')]).toEqual([
        false,
        false,
        false
      ])
      expect(labels(page)).not.toContain('Download')
      expect(page.isStrengthWorkout).toBe(true)
    })

    it('shows a skipped workout as skipped, without fueling', async () => {
      workout.completionStatus = 'SKIPPED'
      const { wrapper, page } = await open()
      page.dayNutrition = { fuelingPlan: { windows: [{ id: 'day' }] } }
      expect(wrapper.text()).toContain('Skipped')
      expect(page.fuelingPlan).toBeNull()
    })

    it('shows a note without status, numbers or steps', async () => {
      Object.assign(workout, { type: 'Note', description: 'Travel day', structuredWorkout: null })
      const { wrapper, page } = await open()
      expect(wrapper.text()).toContain('Travel day')
      expect(wrapper.text()).not.toMatch(/Planned|Build structure|TSS/)
      expect(labels(page)).toContain('Delete')
    })

    it('links the activities of a done workout and can unlink them', async () => {
      Object.assign(workout, { completed: true, completedWorkouts: [{ id: 'a1', title: 'Ride' }] })
      requests['/api/workouts/a1/unlink'] = () => {
        workout.completedWorkouts = []
        return {}
      }
      const { wrapper, page } = await open()
      expect(wrapper.html()).toContain('/workouts/a1')
      expect(labels(page)).not.toContain('Mark as not done')

      page.activityToUnlink = 'a1'
      await page.unlinkActivity()
      expect(fetchMock).toHaveBeenCalledWith('/api/workouts/a1/unlink', {
        method: 'POST',
        body: { plannedWorkoutId: WORKOUT_ID }
      })
      expect(page.linkedActivities).toEqual([])
      expect(labels(page)).toContain('Mark as not done')
    })
  })
})
