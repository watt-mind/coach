// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import AthleteCard from '../../../../app/components/coaching/AthleteCard.vue'
import AthleteNutritionSummary from '../../../../app/components/coaching/AthleteNutritionSummary.vue'
import AthleteDetailPage from '../../../../app/pages/coaching/athletes/[id]/index.vue'
import { useCoachingStore } from '../../../../app/stores/coaching'
import { useUserStore } from '../../../../app/stores/user'

// Untranslated-key passthrough: `useCoachingI18n().tr` falls back to the
// default string and interpolates `{name}` itself when Tolgee returns the key,
// so the expected labels below exercise the same fallback path production
// uses for missing translations.
const { translateMock, useTranslateMock } = vi.hoisted(() => ({
  // Like Tolgee for a missing key: the default value if given, else the key
  translateMock: vi.fn((key: string, fallback?: unknown) =>
    typeof fallback === 'string' ? fallback : key
  ),
  useTranslateMock: vi.fn()
}))

function makeTranslateStub() {
  const t = translateMock
  ;(t as any).value = t
  return t
}

vi.mock('@tolgee/vue', () => ({
  useTranslate: (namespace: string) => {
    useTranslateMock(namespace)
    return { t: makeTranslateStub() }
  },
  useTolgee: () => ({ value: { getLanguage: () => 'en' } })
}))

let routeId = 'athlete-1'
let athletePayload: Record<string, any> | null = null

mockNuxtImport('useRoute', () => () => ({ params: { id: routeId }, query: {} }))
mockNuxtImport('useAuth', () => () => ({
  status: ref('authenticated'),
  data: ref({ user: { id: 'coach-1', onboardingCompleted: true } }),
  getSession: vi.fn().mockResolvedValue(null),
  refresh: vi.fn().mockResolvedValue(null)
}))
mockNuxtImport('useToast', () => () => ({ add: vi.fn() }))

// Renders a real <button> (instead of a shallow stub element) so the test can
// read the bound aria-label/title attributes and click the trigger.
const UButtonStub = defineComponent({
  name: 'UButton',
  inheritAttrs: false,
  emits: ['click'],
  template: `<button type="button" v-bind="$attrs" @click="$emit('click')"><slot /></button>`
})

function buildAthleteResponse(overrides: Record<string, any> = {}) {
  return {
    id: routeId,
    name: 'Ada Athlete',
    email: 'ada@example.test',
    image: null,
    currentFitnessScore: null,
    profileLastUpdated: null,
    recommendations: [],
    wellness: [],
    plannedWorkouts: [],
    events: [],
    workouts: [],
    performanceSummary: null,
    readinessSummary: null,
    zones: null,
    zoneSummary: { ftp: null, lthr: null, maxHr: null },
    stats: { adherence7d: null, completedCount: 0, plannedCount: 0, overduePlannedCount: 0 },
    ...overrides
  }
}

// The page's header (including the act-as trigger) lives inside the `#right`
// slot of `UDashboardNavbar` within `UDashboardPanel`. Plain `shallow: true`
// stubbing drops named-slot content, so both get slot-preserving stubs while
// everything else stays shallow-stubbed.
async function mountPage() {
  const wrapper = await mountSuspended(AthleteDetailPage, {
    shallow: true,
    global: {
      renderStubDefaultSlot: true,
      stubs: {
        UButton: UButtonStub,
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

function findActAsButton(wrapper: Awaited<ReturnType<typeof mountPage>>) {
  const actAs = wrapper.findAll('button').find((button) => button.text().trim() === 'Act As')
  expect(actAs).toBeDefined()
  return actAs!
}

describe('Athlete detail act-as trigger accessible label (CW-642)', () => {
  const fetchMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    fetchMock.mockReset()
    fetchMock.mockImplementation(async (url: string) => {
      if (typeof url === 'string' && url.startsWith('/api/coaching/athletes/')) {
        return athletePayload
      }
      throw new Error(`Unhandled fetch in test: ${url}`)
    })
    // @sidebase/nuxt-auth calls `$fetch.raw` during app init to load the
    // session; give the stub a harmless implementation so that unrelated
    // plugin doesn't pollute this page-level test.
    ;(fetchMock as any).raw = vi.fn().mockResolvedValue({ _data: null })
    vi.stubGlobal('$fetch', fetchMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('keeps the latest workout open when the first preview arrives last', async () => {
    routeId = 'fast-review'
    athletePayload = buildAthleteResponse()
    const wrapper = await mountPage()
    const page = (wrapper.vm as any).$.setupState
    const slow = Promise.withResolvers<unknown>()
    fetchMock.mockReturnValueOnce(slow.promise).mockResolvedValueOnce({ id: 'second' })
    const first = page.openCompletedWorkout({ id: 'first' })
    await page.openCompletedWorkout({ id: 'second' })
    expect(page.selectedWorkout.id).toBe('second')
    slow.resolve({ id: 'first' })
    await first
    expect(page.selectedWorkout.id).toBe('second')
    wrapper.unmount()
  })

  it('shows recovery weight in the viewing coach’s unit', async () => {
    routeId = 'weight'
    athletePayload = buildAthleteResponse({ readinessSummary: { weight: 70 } })
    useUserStore(useNuxtApp().$pinia as any).profile = { weightUnits: 'Pounds' } as any
    const wrapper = await mountPage()
    expect((wrapper.vm as any).$.setupState.recoveryMetrics).toContainEqual({
      label: 'athlete_detail_weight',
      value: '154.3 lbs'
    })
    wrapper.unmount()
  })

  it('shows a useful fallback instead of the failed profile request', async () => {
    routeId = 'failed-profile'
    fetchMock.mockRejectedValueOnce(new Error('[GET] "/api/coaching/athletes/failed-profile": 500'))
    const wrapper = await mountPage()
    expect(wrapper.findComponent({ name: 'UiEmptyState' }).props('description')).toBe(
      'Could not load athlete profile.'
    )
    wrapper.unmount()
  })

  it('shows a useful fallback instead of the failed nutrition request', async () => {
    fetchMock.mockRejectedValueOnce(new Error('[GET] "/api/coaching/athletes/a/nutrition": 500'))
    const wrapper = await mountSuspended(AthleteNutritionSummary, {
      shallow: true,
      props: { athleteId: 'a' }
    })
    await flushPromises()
    expect(wrapper.findComponent({ name: 'UAlert' }).props('description')).toBe(
      'nutrition_error_desc'
    )
    wrapper.unmount()
  })

  it('does not offer coach-only chat from another athlete’s profile', async () => {
    routeId = 'no-chat'
    athletePayload = buildAthleteResponse()
    const wrapper = await mountPage()
    findActAsButton(wrapper)
    expect(wrapper.text()).not.toContain('Ask AI')
    wrapper.unmount()
  })

  it('keeps act-as without offering coach-only chat on an athlete card', async () => {
    const wrapper = await mountSuspended(AthleteCard, {
      shallow: true,
      props: { athlete: buildAthleteResponse() },
      global: {
        stubs: {
          UCard: { template: '<div><slot name="footer" /></div>' },
          UTooltip: { template: '<div><slot /></div>' },
          UButton: UButtonStub
        }
      }
    })
    expect(wrapper.html()).toContain('athlete_card_act_as')
    expect(wrapper.html()).not.toContain('athlete_card_ask_ai')
    wrapper.unmount()
  })

  it.each([
    { scenario: 'name', name: 'Ada Athlete', email: 'ada@example.test', label: 'Ada Athlete' },
    { scenario: 'email only', name: null, email: 'ada@example.test', label: 'ada@example.test' },
    { scenario: 'neither value', name: null, email: null, label: 'Athlete' },
    { scenario: 'empty strings', name: '', email: '', label: 'Athlete' }
  ])(
    'labels and stages the selected athlete with $scenario',
    async ({ scenario, name, email, label }) => {
      routeId = `selected-athlete-${scenario.replaceAll(' ', '-')}`
      athletePayload = buildAthleteResponse({ name, email })

      const wrapper = await mountPage()
      const actAs = findActAsButton(wrapper)
      const store = useCoachingStore()
      store.cancelActingAs()

      expect(useTranslateMock).toHaveBeenCalledWith('coaching')
      expect(translateMock).toHaveBeenCalledWith('athlete_card_act_as_aria', '', {
        name: label,
        noWrap: true
      })
      expect(actAs.attributes('aria-label')).toBe(`View the app as ${label}`)
      expect(actAs.attributes('title')).toBe(`View the app as ${label}`)
      expect(store.pendingActAs).toBeNull()

      await actAs.trigger('click')

      expect(store.pendingActAs).toEqual({ userId: routeId, userName: label })
      expect(store.actingAsUserId).toBeNull()
      wrapper.unmount()
    }
  )
})
