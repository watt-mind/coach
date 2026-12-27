// @vitest-environment nuxt
import { mockNuxtImport, mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import WorkoutEventCard from '../../../../app/components/nutrition/WorkoutEventCard.vue'
import EnergyForecast from '../../../../app/components/nutrition/EnergyForecast.vue'

vi.mock('@tolgee/vue', async (original) => {
  const t = (key: string) => key
  ;(t as any).value = t
  return {
    ...(await original<typeof import('@tolgee/vue')>()),
    useTranslate: () => ({ t }),
    useTolgee: () => ({ value: { getLanguage: () => 'en' } })
  }
})

afterEach(() => vi.useRealTimers())

const { screen, profile } = vi.hoisted(() => ({
  screen: { isWide: true },
  profile: { value: { sportSettings: [{ isDefault: true, types: [], hrZones: [] }] } as any }
}))
vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useMediaQuery: () => ref(screen.isWide)
}))
mockNuxtImport('useUserStore', () => () => ({
  get profile() {
    return profile.value
  }
}))

const card = (workout: Record<string, unknown>) =>
  mountSuspended(WorkoutEventCard, {
    shallow: true,
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
    props: { workout: { id: 'w1', title: 'Ride', type: 'Ride', ...workout } }
  })

describe('workout on the nutrition timeline', () => {
  it('opens the plan of a workout that was marked as done without a recording', async () => {
    const wrapper = await card({ source: 'planned', status: 'completed_plan' })

    expect(wrapper.find('a').attributes('href')).toBe('/workouts/planned/w1')
    expect(wrapper.text()).toContain('status_completed')
  })

  it('loads the zone chart of a recording', async () => {
    const wrapper = await card({ source: 'completed', status: 'completed', hasStreams: true })

    const chart = wrapper.findComponent({ name: 'MiniZoneChart' })
    expect(chart.props('autoLoad')).toBe(true)
    expect(wrapper.find('a').attributes('href')).toBe('/workouts/w1')
  })

  it('loads no streams for a chart that a phone does not show', async () => {
    screen.isWide = false
    const wrapper = await card({ source: 'completed', status: 'completed', hasStreams: true })
    screen.isWide = true

    expect(wrapper.findComponent({ name: 'MiniZoneChart' }).exists()).toBe(false)
  })

  it('loads the streams once, with the zones of the athlete', async () => {
    const recording = { source: 'completed', status: 'completed', hasStreams: true }
    const wrapper = await card(recording)
    const zones = () => wrapper.findComponent({ name: 'MiniZoneChart' }).props('userZones')
    const first = zones()
    await wrapper.setProps({ workout: { id: 'w1', title: 'Ride', type: 'Ride', ...recording } })
    expect(first).toBeTruthy()
    expect(zones()).toBe(first)

    const loaded = profile.value
    profile.value = null
    const early = await card(recording)
    profile.value = loaded
    expect(early.findComponent({ name: 'MiniZoneChart' }).exists()).toBe(false)
  })

  it('shows the intensity and a TSS of 0 that the athlete entered', async () => {
    const wrapper = await card({ source: 'completed', intensity: 0.8, tss: 0, tssEdited: true })

    expect(wrapper.text()).toContain('80% IF')
    expect(wrapper.text()).toContain('0 TSS')
  })

  it('tells a missed workout from a skipped one', async () => {
    const wrapper = await card({ source: 'planned', status: 'missed' })

    expect(wrapper.text()).toContain('status_missed')
    expect(wrapper.text()).not.toContain('status_skipped')
  })
})

describe('fuel level', () => {
  it('moves on while the page stays open', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-03-10T08:00:00Z'))
    const start = Date.now()
    const wrapper = await mountSuspended(EnergyForecast, {
      shallow: true,
      props: {
        points: [
          { dateKey: '2026-03-10', timestamp: start, level: 80 },
          { dateKey: '2026-03-10', timestamp: start + 15 * 60_000, level: 70 }
        ],
        workoutsWithoutStart: []
      }
    })
    const level = () => (wrapper.vm as any).$.setupState.levelNow
    expect(level()).toBe(80)

    await vi.advanceTimersByTimeAsync(16 * 60_000)
    await flushPromises()

    expect(level()).toBe(70)
  })
})
