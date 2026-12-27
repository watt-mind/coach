// @vitest-environment nuxt
import { mountSuspended } from '@nuxt/test-utils/runtime'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'
import { it, expect, vi, afterEach } from 'vitest'
import Timeline from '~/components/WorkoutTimeline.vue'

vi.mock('@tolgee/vue', async (orig) => ({
  ...(await orig<any>()),
  useTranslate: () => ({ t: ref((key: string) => key) })
}))
vi.mock('~/stores/user', () => ({
  useUserStore: () => ({ profile: { temperatureUnits: 'Fahrenheit' } })
}))
afterEach(() => vi.unstubAllGlobals())

it.each([
  [undefined, '°F', 68],
  ['Celsius', '°C', 20],
  ['Fahrenheit', '°F', 68]
] as const)(
  'uses the owner temperature preference %s on the timeline',
  async (ownerTemperatureUnits, unit, expected) => {
    const recording = { time: [0, 1], temp: [20, null] }
    vi.stubGlobal('$fetch', vi.fn().mockResolvedValue(recording))
    const wrapper = await mountSuspended(Timeline, {
      shallow: true,
      props: {
        workoutId: 'w1',
        recording,
        publicToken: ownerTemperatureUnits ? 'shared' : undefined,
        ownerTemperatureUnits
      }
    })
    await flushPromises()
    const vm = wrapper.vm as any
    expect(vm.getChartData('temp').datasets[0].data).toEqual([expected, null])
    expect(vm.availableMetrics.find((m: any) => m.key === 'temp').unit).toBe(unit)
    wrapper.unmount()
  }
)

it.each([
  ['Miles', 'mph', 22.4],
  ['Kilometers', 'km/h', 36]
] as const)('shows recorded speed for %s', async (ownerUnits, unit, speed) => {
  const recording = { time: [0, 1], velocity: [10, null] }
  const wrapper = await mountSuspended(Timeline, {
    shallow: true,
    props: { workoutId: 'w1', recording, ownerUnits, activityType: 'Ride' }
  })
  await flushPromises()
  const vm = wrapper.vm as any
  const data = vm.getChartData('velocity').datasets[0].data
  expect(data[0]).toBeCloseTo(speed, 1)
  expect(data[1]).toBeNull()
  expect(vm.availableMetrics.find((m: any) => m.key === 'velocity').unit).toBe(unit)
  wrapper.unmount()
})
