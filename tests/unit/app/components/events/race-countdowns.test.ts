// @vitest-environment nuxt

import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { computed, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import EventTable from '../../../../../app/components/events/EventTable.vue'
import EventForm from '../../../../../app/components/events/EventForm.vue'
import NextUpCard from '../../../../../app/components/dashboard/NextUpCard.vue'
import GoalCard from '../../../../../app/components/goals/GoalCard.vue'
import PlanSeasonStrip from '../../../../../app/components/plans/dashboard/PlanSeasonStrip.vue'

vi.mock('@tolgee/vue', async (importOriginal) => {
  const t = (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${Object.values(params).join(' | ')}` : key
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    useTranslate: () => ({ t: Object.assign(t, { value: t }) }),
    useTolgee: () => ref({ getLanguage: () => 'en' })
  }
})

// The test worker's Intl zone stays fixed even when its TZ environment changes.
mockNuxtImport('useFormat', (original) => () => original(ref(process.env.TZ || 'UTC')))

const profile = ref({ distanceUnits: 'Kilometers' })
mockNuxtImport('useUserStore', () => () => ({
  get profile() {
    return profile.value
  }
}))
mockNuxtImport('useLocalizedDate', () => () => ({
  formatLocalizedDateRange: () => '',
  formatLocalizedDate: () => ''
}))

const at = (day: string) => `${day}T00:00:00.000Z`

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(new Date('2026-06-03T09:00:00Z'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  profile.value = { distanceUnits: 'Kilometers' }
})

const table = (events: unknown[]) =>
  mountSuspended(EventTable, {
    props: { events, loading: false, currentPage: 1, totalEvents: events.length }
  })

describe('race countdowns', () => {
  it('shows a race of today as today, not as done', async () => {
    const wrapper = await table([{ id: 'r', title: 'Race', date: '2026-06-03T18:00:00Z' }])
    expect(wrapper.text()).toContain('athlete_profile_date_today_title')
    expect(wrapper.text()).not.toContain('table_done')

    const card = await mountSuspended(GoalCard, {
      props: {
        goal: {
          id: 'g',
          title: 'Goal',
          type: 'EVENT',
          events: [{ id: 'r', title: 'Race', date: '2026-06-03T18:00:00Z' }]
        }
      }
    })
    expect(card.text()).toContain('athlete_profile_date_today_title')
    expect(card.text()).not.toContain('card_done')
  })

  it.each([
    ['UTC', '2026-06-04T00:00:30Z'],
    ['America/Los_Angeles', '2026-06-04T07:00:30Z']
  ])('rolls over at midnight on a page left open in %s', async (zone, midnight) => {
    vi.stubEnv('TZ', zone)
    const wrapper = await table([{ id: 'r', title: 'Race', date: at('2026-06-04') }])
    expect(wrapper.text()).toContain('table_days_left 1')

    vi.setSystemTime(new Date(Date.parse(midnight) - 120_000))
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    expect(wrapper.text()).toContain('table_days_left 1')

    vi.setSystemTime(new Date(midnight))
    vi.advanceTimersByTime(60_000)
    await flushPromises()
    expect(wrapper.text()).toContain('athlete_profile_date_today_title')
    expect(wrapper.text()).not.toContain('table_days_left')
  })

  const stageRace = { id: 'tour', title: 'Tour', date: at('2026-06-01'), endDate: at('2026-06-05') }
  const later = { id: 'later', title: 'Later', date: at('2026-06-15') }

  it('keeps a race over several days next up until its last day', async () => {
    const wrapper = await mountSuspended(NextUpCard, {
      shallow: true,
      global: { stubs: { NuxtLink: { template: '<a><slot/></a>' } } },
      props: {
        today: '2026-06-03',
        workouts: [],
        events: [later, stageRace],
        loading: false,
        error: null
      }
    })
    expect(wrapper.text()).toContain('Tour')
    expect(wrapper.text()).toContain('table_running')

    const strip = await mountSuspended(PlanSeasonStrip, {
      props: {
        selectedId: null,
        plan: { blocks: [], goal: { events: [later, stageRace] } }
      }
    })
    expect(strip.text()).toContain('Tour · table_running')
  })

  it('counts a noon race of tomorrow as one day on the plan', async () => {
    const strip = await mountSuspended(PlanSeasonStrip, {
      props: {
        selectedId: null,
        plan: { blocks: [], goal: { events: [{ ...later, date: '2026-06-04T12:00:00Z' }] } }
      }
    })
    expect(strip.text()).toContain('dashboard_countdown Later | 1')
  })
})

describe('units that arrive after the form', () => {
  const stubs = {
    UForm: { template: '<form><slot /></form>' },
    UFormField: { props: ['name'], template: '<div :data-name="name"><slot /></div>' },
    UInput: true,
    USelect: true,
    UCheckbox: true,
    UTextarea: true,
    UButton: true,
    UInputNumber: {
      props: ['modelValue'],
      emits: ['update:modelValue'],
      template:
        '<input :value="modelValue" @input="$emit(\'update:modelValue\', Number($event.target.value))" />'
    }
  }

  it.each([
    ['a new race', null],
    ['a stored race', { id: 'r', date: at('2026-07-01'), distance: 100 }]
  ])('keeps what was typed for %s', async (_case, initialData) => {
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue([]))
    const wrapper = await mountSuspended(EventForm, { props: { initialData }, global: { stubs } })
    const input = wrapper.find<HTMLInputElement>('[data-name="distance"] input')
    await input.setValue('42')

    profile.value = { distanceUnits: 'Miles' }
    await flushPromises()

    expect(input.element.value).toBe('26.1')
  })
})
