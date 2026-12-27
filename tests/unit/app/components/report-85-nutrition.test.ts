// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
