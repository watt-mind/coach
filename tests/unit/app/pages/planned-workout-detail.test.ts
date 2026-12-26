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

mockNuxtImport('useRoute', () => () => ({ params: { id: 'workout-1' }, query: {} }))
const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }))
mockNuxtImport('useToast', () => () => ({ add: addToast }))
const { showQuotaPaywall } = vi.hoisted(() => ({ showQuotaPaywall: vi.fn() }))
mockNuxtImport('useQuotaPaywall', () => () => ({ showQuotaPaywall }))
mockNuxtImport('useFormat', () => () => ({
  formatDateUTC: (_date: unknown, formatStr?: string) => formatStr || '',
  getUserLocalDate: () => new Date('2026-07-31T00:00:00.000Z'),
  timezone: 'UTC'
}))
mockNuxtImport('usePlannedWorkoutNeighbors', () => () => ({
  previousWorkout: ref(null),
  nextWorkout: ref(null),
  neighborsPending: ref(false),
  refreshNeighbors: vi.fn()
}))
mockNuxtImport('useUserRuns', () => () => ({ refresh: vi.fn() }))
mockNuxtImport('useUserRunsState', () => () => ({
  runs: activeRuns,
  onTaskCompleted: (task: string, handler: (run: any) => Promise<void>) => {
    completed[task] = handler
  },
  onTaskFailed: vi.fn()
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
async function mountPage() {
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

      expect(patches()[0]![1].body).toEqual({ text: '- 20m 60%', structureRevision: 5 })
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

    it.each(['generate-workout-messages', 'adjust-structured-workout'])(
      'reports unsuccessful %s output',
      async (taskIdentifier) => {
        respond({ [url]: () => structured(4) })
        await mountState()
        addToast.mockClear()
        showQuotaPaywall.mockClear()
        await completed[taskIdentifier]!({
          taskIdentifier,
          tags: [`planned-workout:${WORKOUT_ID}`],
          output: { success: false, reason: 'QUOTA_EXCEEDED' }
        })
        if (taskIdentifier === 'adjust-structured-workout') {
          expect(showQuotaPaywall).toHaveBeenCalledWith(
            expect.objectContaining({
              operation: 'generate_structured_workout',
              reason: 'quota_exceeded',
              title: 'Usage limit reached'
            })
          )
          expect(addToast).not.toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
        } else {
          expect(addToast).toHaveBeenCalledWith(expect.objectContaining({ color: 'error' }))
        }
        expect(addToast).not.toHaveBeenCalledWith(expect.objectContaining({ color: 'success' }))
      }
    )

    it('ignores a replaced adjustment while its replacement is running', async () => {
      respond({ [url]: () => structured(4) })
      const page = await mountState()
      page.adjusting = true
      addToast.mockClear()
      await completed['adjust-structured-workout']!({
        taskIdentifier: 'adjust-structured-workout',
        tags: [`planned-workout:${WORKOUT_ID}`],
        output: { success: false, stale: true }
      })
      expect(page.adjusting).toBe(true)
      expect(addToast).not.toHaveBeenCalled()
    })

    it('uses the free-tier warning for an adjustment beyond four weeks', async () => {
      respond({ [url]: () => structured(4) })
      const page = await mountState()
      page.adjusting = true
      addToast.mockClear()
      await completed['adjust-structured-workout']!({
        taskIdentifier: 'adjust-structured-workout',
        tags: [`planned-workout:${WORKOUT_ID}`],
        output: { success: false, reason: 'FREE_TIER_LIMIT', message: 'English worker text' }
      })
      expect(page.adjusting).toBe(false)
      expect(addToast).toHaveBeenCalledWith(
        expect.objectContaining({
          color: 'warning',
          description: expect.stringContaining('4 weeks')
        })
      )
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
})
